"""Local Smart Turn inference. Reads bounded PCM requests; never accesses a microphone or network."""
import base64
import json
import os
import sys
import time
from pathlib import Path

sys.path.insert(0, (sys.argv[2] if len(sys.argv) > 2 else "") or str(Path(__file__).parent / "python-deps"))
os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"
import numpy as np
import onnxruntime as ort
from transformers import WhisperFeatureExtractor

options = ort.SessionOptions()
options.inter_op_num_threads = 1
options.intra_op_num_threads = 2
session = ort.InferenceSession(sys.argv[1], options, providers=["CPUExecutionProvider"])
extractor = WhisperFeatureExtractor(chunk_length=8)
print(json.dumps({"ready": True}), flush=True)
for line in sys.stdin:
    try:
        request = json.loads(line)
        started = time.perf_counter()
        audio = np.frombuffer(base64.b64decode(request["pcm"], validate=True), dtype="<f4").copy()
        if not 0 < len(audio) <= 128000 or not np.isfinite(audio).all():
            raise ValueError("invalid_audio")
        audio = np.pad(audio, (128000 - len(audio), 0))
        features = extractor(audio, sampling_rate=16000, return_tensors="np", padding="max_length",
                             max_length=128000, truncation=True, do_normalize=True).input_features.astype(np.float32)
        probability = float(session.run(None, {"input_features": features})[0].reshape(-1)[0])
        print(json.dumps({"id": request["id"], "probability": probability,
                          "inferenceMs": (time.perf_counter() - started) * 1000}), flush=True)
    except Exception as error:
        print(json.dumps({"id": request.get("id") if "request" in locals() else None,
                          "error": type(error).__name__}), flush=True)
