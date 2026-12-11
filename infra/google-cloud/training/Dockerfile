FROM pytorch/pytorch:2.14.1-cuda12.6-cudnn9-runtime

ENV PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    HF_HOME=/root/.cache/huggingface \
    TOKENIZERS_PARALLELISM=false

WORKDIR /app

COPY ml/training/requirements.txt /app/ml/training/requirements.txt
RUN python -m pip install --upgrade pip && \
    python -m pip install -r /app/ml/training/requirements.txt

COPY ml /app/ml

RUN python -m py_compile /app/ml/training/train_sft.py /app/ml/prepare_dataset.py && \
    python -c "import torch, transformers, peft; print('torch', torch.__version__); print('transformers', transformers.__version__); print('peft', peft.__version__)"

ENTRYPOINT ["python", "/app/ml/training/train_sft.py"]
