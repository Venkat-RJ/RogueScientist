# /// script
# requires-python = ">=3.11,<3.14"
# dependencies = ["datasets>=4,<6", "huggingface_hub>=1,<3"]
# ///
import argparse
import itertools
import json
from datasets import Features, get_dataset_config_names, get_dataset_split_names, load_dataset
from huggingface_hub import HfApi

parser = argparse.ArgumentParser()
parser.add_argument("kind", choices=["dataset"])
parser.add_argument("repo")
parser.add_argument("--revision", default="main")
parser.add_argument("--config")
parser.add_argument("--stream", action="store_true", help="Emit the selected rows as JSON Lines")
parser.add_argument("--split")
parser.add_argument("--limit", type=int, default=3)
args = parser.parse_args()
revision = HfApi().dataset_info(args.repo, revision=args.revision).sha
configs = get_dataset_config_names(args.repo, revision=revision)
config = args.config or configs[0]
splits = get_dataset_split_names(args.repo, config, revision=revision)
split = args.split or splits[0]
if args.limit < 0 or (not args.stream and args.limit > 1000):
    parser.error("Choose 0 to 1000 sample rows per preview.")
data = load_dataset(args.repo, config, revision=revision, split=split, streaming=True)
if args.stream:
    for row in itertools.islice(data, args.limit):
        print(json.dumps(row, default=str, ensure_ascii=False))
    raise SystemExit
samples = list(itertools.islice(data, args.limit))
features = data.features
if features is None and samples:
    import pyarrow
    features = Features.from_arrow_schema(pyarrow.Table.from_pylist(samples).schema)
print(json.dumps(dict(repo=args.repo, revision=revision, configs=configs, config=config, splits=splits, split=split,
                      schema=features.to_dict() if features else None, schemaSource="declared" if data.features else "sample",
                      samples=samples), default=str, ensure_ascii=False))
