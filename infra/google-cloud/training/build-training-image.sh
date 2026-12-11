#!/usr/bin/env bash
set -euo pipefail

PROJECT_ID="${PROJECT_ID:-dev-spirit-470300-g0}"
REGION="${REGION:-europe-west1}"
AR_REPOSITORY="${AR_REPOSITORY:-fibredraft-training}"
IMAGE_NAME="${IMAGE_NAME:-train-sft}"
IMAGE_TAG="${IMAGE_TAG:-v0.1.0}"
IMAGE_URI="${REGION}-docker.pkg.dev/${PROJECT_ID}/${AR_REPOSITORY}/${IMAGE_NAME}:${IMAGE_TAG}"

command -v gcloud >/dev/null 2>&1 || {
  echo "ERROR: Run this script from Google Cloud Shell or install gcloud." >&2
  exit 1
}

gcloud config set project "$PROJECT_ID"
gcloud services enable artifactregistry.googleapis.com cloudbuild.googleapis.com --project="$PROJECT_ID"

if ! gcloud artifacts repositories describe "$AR_REPOSITORY" \
  --location="$REGION" --project="$PROJECT_ID" >/dev/null 2>&1; then
  gcloud artifacts repositories create "$AR_REPOSITORY" \
    --repository-format=docker \
    --location="$REGION" \
    --description="Private FiberDraft model training images" \
    --project="$PROJECT_ID"
fi

echo "Building private image:"
echo "  $IMAGE_URI"
echo "This uses Cloud Build and may incur build/storage charges."
gcloud builds submit \
  --project="$PROJECT_ID" \
  --region="$REGION" \
  --config=infra/google-cloud/training/cloudbuild.yaml \
  --substitutions="_IMAGE_URI=$IMAGE_URI" \
  .

echo
echo "IMAGE_URI=$IMAGE_URI"
