# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = [
#   "fastapi>=0.115",
#   "uvicorn[standard]>=0.32",
#   "numpy>=1.26",
#   "onnxruntime>=1.19",
#   "huggingface_hub>=0.26",
#   "transformers>=5.0.0rc1",
#   "faster-whisper==1.2.1",
#   "ctranslate2==4.6.0; sys_platform != 'win32'",
#   "ctranslate2==4.7.1; sys_platform == 'win32'",
#   "espeakng-loader==0.2.4",
# ]
# ///
"""CPU voice: Whisper transcription and a basic synthetic voice, without MLX or system installs."""
import argparse
import json
import os
import runpy
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
os.environ["VOICE_CPU"] = "1"

def main(default_part="all"):
    parser = argparse.ArgumentParser()
    parser.add_argument("--port", type=int)
    parser.add_argument("--prefetch", action="store_true")
    parser.add_argument("--part", choices=("all", "ears", "mouth"), default=default_part)
    args = parser.parse_args()
    if args.prefetch:
        from parent_watch import follow_core_during_prefetch
        follow_core_during_prefetch()
        from portable_speech import prefetch
        prefetch(lambda got, total: print(json.dumps({"received": got, "total": total}), flush=True), args.part)
    else:
        runpy.run_path(os.path.join(os.path.dirname(__file__), "engine.py"), run_name="__main__")


if __name__ == "__main__":
    main()
