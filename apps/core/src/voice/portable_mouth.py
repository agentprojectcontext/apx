# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = [
#   "fastapi>=0.115",
#   "uvicorn>=0.32",
#   "numpy>=1.26",
#   "espeakng-loader==0.2.4",
# ]
# ///
"""CPU synthesis without transcription or call dependencies."""
from portable import main

if __name__ == "__main__":
    main("mouth")
