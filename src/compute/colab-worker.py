"""Job control executed on a Colab runtime through the official CLI."""

import base64
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import stat
import subprocess
import sys
import time


CONTROL_ROOT = Path('/content/roguescientist-compute')
CHUNK_SIZE = 32 * 1024


def read_json(path):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return None


def write_json(path, value):
    temporary = path.with_name('.' + path.name + '.tmp')
    temporary.write_text(json.dumps(value, separators=(',', ':')))
    temporary.replace(path)


def path_in(work, relative):
    parts = relative.split('/')
    if any(part in ('', '.', '..') or '\\' in part for part in parts):
        raise ValueError(f'Invalid relative path: {relative!r}')
    target = work
    for part in parts:
        target = target / part
        if target.is_symlink():
            raise ValueError(f'Symlinks are unsupported: {relative!r}')
    return target


def proc_fields(pid):
    # The command in /proc/<pid>/stat can contain spaces and parentheses.
    return Path(f'/proc/{pid}/stat').read_text().rsplit(')', 1)[1].split()


def process_identity(pid):
    with contextlib.suppress(OSError, IndexError):
        fields = proc_fields(pid)
        if fields[0] != 'Z':
            return fields[19]
    return None


def process_usage(group):
    ticks, memory = 0, 0
    for proc in Path('/proc').iterdir():
        if not proc.name.isdecimal():
            continue
        with contextlib.suppress(OSError, IndexError):
            fields = proc_fields(proc.name)
            if int(fields[2]) == group:
                ticks += int(fields[11]) + int(fields[12])
                memory += int(fields[21]) * os.sysconf('SC_PAGE_SIZE')
    return ticks / os.sysconf('SC_CLK_TCK'), memory


def gpu_values(fields):
    try:
        result = subprocess.run(
            ['nvidia-smi', f'--query-gpu={fields}', '--format=csv,noheader,nounits'],
            capture_output=True, text=True, check=True, timeout=4,
        )
        return [value.strip() for value in result.stdout.splitlines()[0].split(',')]
    except (OSError, subprocess.SubprocessError, IndexError):
        return []


def hardware():
    disk = shutil.disk_usage('/content')
    result = {
        'cpuCount': len(os.sched_getaffinity(0)),
        'memoryBytes': os.sysconf('SC_PHYS_PAGES') * os.sysconf('SC_PAGE_SIZE'),
        'storageBytes': disk.total,
        'freeBytes': disk.free,
    }
    gpu = gpu_values('name,memory.total')
    if len(gpu) == 2 and gpu[1].isdecimal():
        result.update(gpuName=gpu[0], gpuMemoryBytes=int(gpu[1]) * 1024**2)
    return result


def signal_group(pid, sig):
    with contextlib.suppress(ProcessLookupError):
        os.killpg(pid, sig)


def supervise(root):
    request = read_json(root / 'request.json')
    state_file = root / 'status.json'
    begin = time.monotonic()
    state = {'status': 'running', 'usage': {'elapsedMs': 0}}
    work = root / 'work'
    env = dict(os.environ, PYTHONUNBUFFERED='1', ROGUESCIENTIST_ARTIFACT_DIR=str(root / 'artifacts'),
               ROGUESCIENTIST_METRICS_FILE=str(root / 'metrics.jsonl'), ROGUESCIENTIST_JOB_ID=str(request.get('id') or ''))
    deadline = time.monotonic() + max(0, request['deadlineAt'] / 1000 - time.time())
    cancellation = root / 'cancel'
    child = None
    try:
        with (root / 'job.log').open('ab', buffering=0) as log:
            if cancellation.exists() or time.monotonic() >= deadline:
                state['status'] = 'cancelled'
            else:
                child = subprocess.Popen(request['argv'], cwd=work, env=env, stdout=log,
                                         stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                                         start_new_session=True)
                last_seconds, last_cpu = 0, 0
                while (code := child.poll()) is None:
                    seconds = time.monotonic() - begin
                    cpu, memory = process_usage(child.pid)
                    usage = {'elapsedMs': round(seconds * 1000), 'memoryBytes': memory}
                    if seconds > last_seconds:
                        usage['cpuPercent'] = max(0, 100 * (cpu - last_cpu) / (seconds - last_seconds))
                    last_seconds, last_cpu = seconds, cpu
                    state['usage'] = usage
                    write_json(state_file, state)
                    if cancellation.exists() or time.monotonic() >= deadline:
                        signal_group(child.pid, signal.SIGTERM)
                        try:
                            code = child.wait(timeout=5)
                        except subprocess.TimeoutExpired:
                            signal_group(child.pid, signal.SIGKILL)
                            code = child.wait()
                        state['status'] = 'cancelled'
                        break
                    time.sleep(0.5)
                signal_group(child.pid, signal.SIGKILL)
                if state['status'] != 'cancelled':
                    state['status'] = 'completed' if code == 0 else 'failed'
                state['exitCode'] = code
    except Exception as error:
        if child and child.poll() is None:
            signal_group(child.pid, signal.SIGKILL)
            child.wait()
        state.update(status='failed', error=str(error))
    state['usage']['elapsedMs'] = round((time.monotonic() - begin) * 1000)
    write_json(state_file, state)


def tail(path, offset):
    try:
        with path.open('rb') as stream:
            stream.seek(offset)
            data = stream.read(CHUNK_SIZE)
            return {'data': base64.b64encode(data).decode(), 'more': bool(stream.read(1))}
    except FileNotFoundError:
        return {'data': '', 'more': False}


def manifest(root, requested, max_size):
    files = {}
    work, artifacts = root / 'work', root / 'artifacts'

    def add(file, base):
        kind = file.lstat()
        if stat.S_ISDIR(kind.st_mode):
            return
        relative_file = file.relative_to(base).as_posix()
        if not stat.S_ISREG(kind.st_mode):
            raise ValueError(f'Output must be a regular file: {relative_file}')
        if kind.st_size > max_size:
            raise ValueError(f'Output exceeds Colab CLI transfer limit: {relative_file}')
        with file.open('rb') as stream:
            digest = hashlib.file_digest(stream, 'sha256').hexdigest()
        files[relative_file] = {'path': relative_file, 'remotePath': file.relative_to(root).as_posix(),
                                'size': kind.st_size, 'sha256': digest}

    for relative in set(requested):
        if path_in(artifacts, relative).exists():
            continue
        target = path_in(work, relative)
        if not target.exists():
            raise FileNotFoundError(f'Expected output is missing: {relative}')
        for file in target.rglob('*') if target.is_dir() else [target]:
            add(file, work)
    for file in artifacts.rglob('*'):
        add(file, artifacts)
    return [files[name] for name in sorted(files)]


def handle(request, source):
    action = request['action']
    if action == 'hardware':
        return hardware()
    root = CONTROL_ROOT / request['id']
    work = root / 'work'
    if action == 'prepare':
        work.mkdir(parents=True, exist_ok=True)
        (root / 'artifacts').mkdir(exist_ok=True)
        (root / 'worker.py').write_bytes(source)
        for directory in request['directories']:
            path_in(work, directory).mkdir(parents=True, exist_ok=True)
        return {}
    if action == 'launch':
        with (root / 'launch.lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            if (root / 'request.json').exists():
                return {}
            for entry in request['files']:
                path_in(work, entry['path']).chmod(entry['mode'] & 0o777)
            write_json(root / 'request.json', request)
            worker = subprocess.Popen([sys.executable, str(root / 'worker.py'), str(root)],
                                      stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                      stderr=subprocess.DEVNULL, start_new_session=True)
            write_json(root / 'worker.json', {'pid': worker.pid, 'identity': process_identity(worker.pid)})
        return {}
    if action == 'cancel':
        (root / 'cancel').touch()
        return {}
    if action == 'manifest':
        return manifest(root, request['outputs'], request['maxSize'])
    if action == 'poll':
        state = read_json(root / 'status.json') or {'status': 'missing'}
        worker = read_json(root / 'worker.json')
        worker_active = worker and worker['identity'] and process_identity(worker['pid']) == worker['identity']
        if state['status'] in ('missing', 'running'):
            if worker_active:
                state['status'] = 'running'
            elif (root / 'request.json').exists():
                state.update(status='lost', error='The Colab job supervisor exited without reporting an outcome.')
        if state['status'] == 'running':
            gpu = gpu_values('utilization.gpu,memory.used')
            if len(gpu) == 2 and all(value.isdecimal() for value in gpu):
                state.setdefault('usage', {}).update(gpuPercent=int(gpu[0]), gpuMemoryBytes=int(gpu[1]) * 1024**2)
        state['log'] = tail(root / 'job.log', request['logOffset'])
        state['metrics'] = tail(root / 'metrics.jsonl', request['metricsOffset'])
        return state
    raise ValueError(f'Unknown action: {action}')


if __name__ == '__main__':
    supervise(Path(sys.argv[1]))
