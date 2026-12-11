#!/usr/bin/env python3
"""Dry-run-first launcher for FiberDraft's custom LoRA training container.

No cloud job is created unless --submit is explicitly supplied. This uses a
Vertex AI CustomJob (not a Vertex Model upload/deployment), so the LoRA adapter
and metrics remain normal GCS artifacts under --output-uri.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timezone
from typing import Any

from google.cloud import aiplatform


DEFAULT_PROJECT = "dev-spirit-470300-g0"
DEFAULT_REGION = "europe-west1"
DEFAULT_BASE_MODEL = "Qwen/Qwen3.5-0.8B-Base"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", default=DEFAULT_PROJECT)
    parser.add_argument("--region", default=DEFAULT_REGION)
    parser.add_argument("--staging-bucket", required=True, help="gs:// bucket used by Vertex AI staging")
    parser.add_argument("--container-uri", required=True, help="Private Artifact Registry training image URI")
    parser.add_argument("--train-uri", required=True, help="gs:// URI for prepared train.jsonl")
    parser.add_argument("--validation-uri", required=True, help="gs:// URI for prepared validation.jsonl")
    parser.add_argument("--test-uri", default="", help="Optional gs:// URI for prepared test.jsonl")
    parser.add_argument("--output-uri", required=True, help="gs:// output directory for adapter and manifest")
    parser.add_argument("--base-model", default=DEFAULT_BASE_MODEL)
    parser.add_argument("--machine-type", required=True, help="Must support the chosen accelerator in the selected region")
    parser.add_argument("--accelerator-type", required=True, help="Example: NVIDIA_TESLA_T4; check regional availability first")
    parser.add_argument("--accelerator-count", type=int, default=1)
    parser.add_argument("--boot-disk-size-gb", type=int, default=200)
    parser.add_argument("--max-seq-length", type=int, default=4096)
    parser.add_argument("--epochs", type=float, default=3.0)
    parser.add_argument("--learning-rate", type=float, default=2e-4)
    parser.add_argument("--batch-size", type=int, default=1)
    parser.add_argument("--gradient-accumulation-steps", type=int, default=8)
    parser.add_argument("--lora-r", type=int, default=16)
    parser.add_argument("--lora-alpha", type=int, default=32)
    parser.add_argument("--job-name", default="")
    parser.add_argument("--submit", action="store_true", help="Actually create and start the billable Vertex AI CustomJob")
    return parser.parse_args()


def validate_gcs_uri(value: str, name: str, allow_directory: bool = False) -> None:
    if not value.startswith("gs://"):
        raise ValueError(f"{name} must be a gs:// URI.")
    tail = value[5:]
    if "/" not in tail or not tail.split("/", 1)[0]:
        raise ValueError(f"{name} must include both bucket and object/directory.")
    if not allow_directory and value.endswith("/"):
        raise ValueError(f"{name} must identify a file object, not a directory.")


def main() -> int:
    args = parse_args()
    validate_gcs_uri(args.staging_bucket.rstrip("/") + "/staging", "staging-bucket", allow_directory=True)
    validate_gcs_uri(args.train_uri, "train-uri")
    validate_gcs_uri(args.validation_uri, "validation-uri")
    if args.test_uri:
        validate_gcs_uri(args.test_uri, "test-uri")
    validate_gcs_uri(args.output_uri.rstrip("/") + "/model", "output-uri", allow_directory=True)

    if args.accelerator_count < 1:
        raise ValueError("--accelerator-count must be at least 1.")
    if args.boot_disk_size_gb < 100:
        raise ValueError("--boot-disk-size-gb must be at least 100.")
    if args.max_seq_length < 512:
        raise ValueError("--max-seq-length must be at least 512.")
    if not re.fullmatch(r"[a-z][a-z0-9-]{2,62}", args.job_name or "fibredraft-train"):
        if args.job_name:
            raise ValueError("job-name must start with a letter and contain lowercase letters, numbers, and hyphens.")

    timestamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
    job_name = args.job_name or f"fibredraft-sft-{timestamp}"
    base_output_dir = args.output_uri.rstrip("/") + f"/{job_name}"

    train_args = [
        "--base-model", args.base_model,
        "--train-uri", args.train_uri,
        "--validation-uri", args.validation_uri,
        "--max-seq-length", str(args.max_seq_length),
        "--epochs", str(args.epochs),
        "--learning-rate", str(args.learning_rate),
        "--batch-size", str(args.batch_size),
        "--gradient-accumulation-steps", str(args.gradient_accumulation_steps),
        "--lora-r", str(args.lora_r),
        "--lora-alpha", str(args.lora_alpha),
        "--gradient-checkpointing",
    ]
    if args.test_uri:
        train_args.extend(["--test-uri", args.test_uri])

    worker_pool_specs = [
        {
            "machine_spec": {
                "machine_type": args.machine_type,
                "accelerator_type": args.accelerator_type,
                "accelerator_count": args.accelerator_count,
            },
            "replica_count": 1,
            "disk_spec": {
                "boot_disk_type": "pd-ssd",
                "boot_disk_size_gb": args.boot_disk_size_gb,
            },
            "container_spec": {
                "image_uri": args.container_uri,
                "command": ["python", "/app/ml/training/train_sft.py"],
                "args": train_args,
            },
        }
    ]

    request: dict[str, Any] = {
        "project": args.project,
        "region": args.region,
        "display_name": job_name,
        "staging_bucket": args.staging_bucket.rstrip("/"),
        "base_output_dir": base_output_dir,
        "worker_pool_specs": worker_pool_specs,
        "creates_vertex_model": False,
        "deploys_endpoint": False,
        "submit": args.submit,
    }
    print(json.dumps(request, indent=2))

    if not args.submit:
        print("\nDRY RUN ONLY. No Vertex AI job or GPU has been created.")
        print("Review region/quota/pricing and add --submit only when you explicitly approve the spend.")
        return 0

    aiplatform.init(
        project=args.project,
        location=args.region,
        staging_bucket=args.staging_bucket.rstrip("/"),
    )
    job = aiplatform.CustomJob(
        display_name=job_name,
        worker_pool_specs=worker_pool_specs,
        base_output_dir=base_output_dir,
        project=args.project,
        location=args.region,
        staging_bucket=args.staging_bucket.rstrip("/"),
        labels={"app": "fibredraft", "purpose": "sft-training"},
    )
    job.run(sync=False)
    print(f"Submitted Vertex AI CustomJob: {job.resource_name}")
    print(f"Adapter/metrics output directory: {base_output_dir}/model/")
    print("This job does not upload a Vertex AI Model resource or deploy an endpoint.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
