#!/usr/bin/env bash
set -euo pipefail

# Safe initial setup only: APIs + private versioned bucket.
# No GPU/VM/custom training job/model endpoint is created by this script.

PROJECT_ID="${PROJECT_ID:-dev-spirit-470300-g0}"
REGION="${REGION:-europe-west1}"
BUCKET_NAME="${BUCKET_NAME:-${PROJECT_ID}-fibredraft-ml-20261211}"
BUCKET_URI="gs://${BUCKET_NAME}"

if ! command -v gcloud >/dev/null 2>&1; then
  echo "ERROR: gcloud CLI not found. Run this from Google Cloud Shell or install the Google Cloud CLI." >&2
  exit 1
fi

printf 'Project: %s\nRegion: %s\nBucket: %s\n' "$PROJECT_ID" "$REGION" "$BUCKET_URI"

gcloud config set project "$PROJECT_ID"

# Read-only access check before enabling services or creating the bucket.
ACTUAL_PROJECT="$(gcloud projects describe "$PROJECT_ID" --format='value(projectId)')"
if [[ "$ACTUAL_PROJECT" != "$PROJECT_ID" ]]; then
  echo "ERROR: Project lookup did not return the expected project ID." >&2
  exit 1
fi

# Enabling an API does not create compute resources. Billing may still be required
# before Vertex AI jobs or Cloud Storage usage can proceed.
gcloud services enable \
  aiplatform.googleapis.com \
  storage.googleapis.com \
  --project="$PROJECT_ID"

if gcloud storage buckets describe "$BUCKET_URI" --format='value(name)' >/dev/null 2>&1; then
  echo "Bucket already exists and is accessible; preserving its existing location."
else
  gcloud storage buckets create "$BUCKET_URI" \
    --project="$PROJECT_ID" \
    --location="$REGION" \
    --default-storage-class=STANDARD \
    --uniform-bucket-level-access \
    --public-access-prevention \
    --soft-delete-duration=7d
fi

# Preserve overwritten/deleted object generations. The original manual drawing
# and all revision artifacts should be written under unique, revisioned object paths.
gcloud storage buckets update "$BUCKET_URI" --versioning
gcloud storage buckets update "$BUCKET_URI" --uniform-bucket-level-access
gcloud storage buckets update "$BUCKET_URI" --public-access-prevention

echo
echo "FiberDraft ML storage foundation is ready."
echo "PROJECT_ID=${PROJECT_ID}"
echo "REGION=${REGION}"
echo "BUCKET_URI=${BUCKET_URI}"
echo
echo "Suggested prefixes:"
echo "  ${BUCKET_URI}/raw/references/"
echo "  ${BUCKET_URI}/projects/<project-id>/revisions/<revision-id>/"
echo "  ${BUCKET_URI}/training-pairs/"
echo "  ${BUCKET_URI}/datasets/<dataset-version>/"
echo "  ${BUCKET_URI}/model-artifacts/<model-version>/"
echo
echo "No GPU job or model deployment has been created."
