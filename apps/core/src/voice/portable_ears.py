# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = [
#   "fastapi>=0.115",
#   "uvicorn>=0.32",
#   "numpy>=1.26",
#   "huggingface_hub>=0.26",
#   "faster-whisper==1.2.1",
#   "ctranslate2==4.6.0; sys_platform != 'win32'",
#   "ctranslate2==4.7.1; sys_platform == 'win32'",
# ]
# ///
"""CPU transcription without synthesis or call turn detection dependencies."""
from portable import main

if __name__ == "__main__":
    main("ears")
