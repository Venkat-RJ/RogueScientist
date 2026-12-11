"""Train a small PyTorch classifier on a reproducible two-spiral dataset."""

import argparse
import csv
import hashlib
import json
import math
import os
import random
from pathlib import Path

import torch
from torch import nn


def generate(path: Path) -> None:
    rng = random.Random(20261206)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", newline="") as file:
        rows = csv.writer(file, lineterminator="\n")
        rows.writerow(["x", "y", "label", "split"])
        for label in range(2):
            for index in range(600):
                radius = 0.15 + 0.85 * (index + 0.5) / 600
                angle = 4 * math.pi * radius + label * math.pi
                x = radius * math.sin(angle) + rng.gauss(0, 0.02)
                y = radius * math.cos(angle) + rng.gauss(0, 0.02)
                split = ("test", "validation", "train", "train", "train")[index % 5]
                rows.writerow([f"{x:.8f}", f"{y:.8f}", label, split])
    print(json.dumps({"dataset": str(path), "rows": 1200, "sha256": digest(path)}))


def digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_split(path: Path, split: str, device: torch.device) -> tuple[torch.Tensor, torch.Tensor]:
    with path.open(newline="") as file:
        rows = [row for row in csv.DictReader(file) if row["split"] == split]
    if not rows:
        raise ValueError(f"Dataset has no {split} rows")
    features = torch.tensor([[float(row["x"]), float(row["y"])] for row in rows], device=device)
    targets = torch.tensor([int(row["label"]) for row in rows], device=device)
    return features, targets


def select_device(name: str) -> torch.device:
    if name == "cuda" and not torch.cuda.is_available():
        raise RuntimeError("CUDA was requested, but PyTorch reports no CUDA accelerator")
    if name == "mps" and not torch.backends.mps.is_available():
        raise RuntimeError("MPS was requested, but PyTorch reports no Apple Metal accelerator")
    return torch.device(name)


def new_model(device: torch.device) -> nn.Module:
    return nn.Sequential(
        nn.Linear(2, 64),
        nn.Tanh(),
        nn.Linear(64, 64),
        nn.Tanh(),
        nn.Linear(64, 2),
    ).to(device)


def evaluate(model: nn.Module, features: torch.Tensor, targets: torch.Tensor) -> tuple[float, float]:
    model.eval()
    with torch.inference_mode():
        logits = model(features)
        loss = nn.functional.cross_entropy(logits, targets).item()
        accuracy = (logits.argmax(1) == targets).float().mean().item()
    return loss, accuracy


def save_atomically(payload: dict, path: Path) -> None:
    pending = path.with_name(f".{path.name}.partial")
    try:
        torch.save(payload, pending)
        pending.replace(path)
    finally:
        pending.unlink(missing_ok=True)


def emit_metrics(metrics: dict) -> None:
    line = json.dumps(metrics, allow_nan=False)
    if destination := os.environ.get("ROGUESCIENTIST_METRICS_FILE"):
        with Path(destination).open("a") as file:
            file.write(line + "\n")
    print(line, flush=True)


def train(args: argparse.Namespace) -> None:
    device = select_device(args.device)
    torch.manual_seed(args.seed)
    x_train, y_train = read_split(args.data, "train", device)
    x_val, y_val = read_split(args.data, "validation", device)
    data_sha256 = digest(args.data)
    config = {"seed": args.seed, "lr": args.lr}
    model = new_model(device)
    optimizer = torch.optim.Adam(model.parameters(), lr=args.lr)
    out = Path(os.environ.get("ROGUESCIENTIST_ARTIFACT_DIR", "."))
    out.mkdir(parents=True, exist_ok=True)
    best = None
    start_epoch = 1
    if args.resume:
        checkpoint = torch.load(args.resume, map_location="cpu", weights_only=True)
        if checkpoint["data_sha256"] != data_sha256 or checkpoint["config"] != config:
            raise ValueError("Resume requires the same dataset, seed and learning rate")
        start_epoch = checkpoint["epoch"] + 1
        if start_epoch > args.epochs:
            raise ValueError("The requested final epoch must follow the checkpoint epoch")
        model.load_state_dict(checkpoint["weights"])
        optimizer.load_state_dict(checkpoint["optimizer"])
        best = checkpoint["best"]
        save_atomically(best, out / "best.pt")

    hardware = torch.cuda.get_device_name(device) if device.type == "cuda" else device.type
    print(json.dumps({"device": device.type, "hardware": hardware, "train_rows": len(y_train),
                      "validation_rows": len(y_val), "dataset_sha256": data_sha256}), flush=True)
    for epoch in range(start_epoch, args.epochs + 1):
        model.train()
        generator = torch.Generator().manual_seed(args.seed + epoch)
        order = torch.randperm(len(y_train), generator=generator).to(device)
        batch_losses = []
        for batch in order.split(128):
            optimizer.zero_grad(set_to_none=True)
            loss = nn.functional.cross_entropy(model(x_train[batch]), y_train[batch])
            loss.backward()
            optimizer.step()
            batch_losses.append(loss.detach() * batch.numel())
        val_loss, accuracy = evaluate(model, x_val, y_val)
        train_loss = torch.stack(batch_losses).sum().item() / len(y_train)
        if best is None or (accuracy, -val_loss) > (best["score"], -best["loss"]):
            best = {
                "config": config, "data_sha256": data_sha256, "epoch": epoch,
                "score": accuracy, "loss": val_loss,
                "weights": {name: value.detach().cpu().clone() for name, value in model.state_dict().items()},
            }
            save_atomically(best, out / "best.pt")
        if epoch == start_epoch or epoch % 5 == 0 or epoch == args.epochs:
            save_atomically({
                "config": config, "data_sha256": data_sha256, "epoch": epoch,
                "weights": model.state_dict(), "optimizer": optimizer.state_dict(), "best": best,
            }, out / "checkpoint.pt")
        emit_metrics({"epoch": epoch, "loss": val_loss, "score": accuracy, "train_loss": train_loss})


def verify(args: argparse.Namespace) -> None:
    device = select_device(args.device)
    checkpoint = torch.load(args.checkpoint, map_location="cpu", weights_only=True)
    if checkpoint["data_sha256"] != digest(args.data):
        raise ValueError("Checkpoint dataset digest does not match the verification dataset")
    model = new_model(device)
    model.load_state_dict(checkpoint["weights"])
    features, targets = read_split(args.data, "test", device)
    loss, accuracy = evaluate(model, features, targets)
    print(json.dumps({"split": "test", "samples": len(targets), "epoch": checkpoint["epoch"],
                      "device": device.type, "loss": loss, "score": accuracy}))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    generate_cmd = commands.add_parser("generate")
    generate_cmd.add_argument("--data", type=Path, required=True)
    train_cmd = commands.add_parser("train")
    train_cmd.add_argument("--data", type=Path, required=True)
    train_cmd.add_argument("--device", choices=["cpu", "mps", "cuda"], default="cpu")
    train_cmd.add_argument("--seed", type=int, default=17)
    train_cmd.add_argument("--lr", type=float, default=0.01)
    train_cmd.add_argument("--epochs", type=int, default=100)
    train_cmd.add_argument("--resume", type=Path)
    verify_cmd = commands.add_parser("verify")
    verify_cmd.add_argument("--data", type=Path, required=True)
    verify_cmd.add_argument("--checkpoint", type=Path, required=True)
    verify_cmd.add_argument("--device", choices=["cpu", "mps", "cuda"], default="cpu")
    args = parser.parse_args()
    torch.set_num_threads(1)
    if args.command == "generate":
        generate(args.data)
    elif args.command == "train":
        if not math.isfinite(args.lr) or args.lr <= 0 or args.epochs < 1:
            parser.error("--lr and --epochs must be finite and positive")
        train(args)
    else:
        verify(args)


if __name__ == "__main__":
    main()
