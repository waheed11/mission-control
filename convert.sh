#!/bin/bash
# High-quality convert from .webm to .mp4 for X/TikTok

if [ "$#" -ne 1 ]; then
    echo "Usage: ./convert.sh <input_file.webm>"
    exit 1
fi

INPUT_FILE="$1"
# Create an output filename by replacing .webm with _converted.mp4
OUTPUT_FILE="${INPUT_FILE%.webm}_converted.mp4"

if ! command -v ffmpeg &> /dev/null; then
    echo "Error: ffmpeg is not installed. Please install it using:"
    echo "sudo apt update && sudo apt install ffmpeg"
    exit 1
fi

echo "🎥 Converting $INPUT_FILE to $OUTPUT_FILE ..."

# -c:v libx264: H.264 video codec (standard for social media)
# -preset slow: Better compression ratio and quality
# -crf 22: Good visual quality balance (Constant Rate Factor)
# -c:a aac: AAC audio codec (standard for social media)
# -b:a 192k: Good audio bitrate
# -pix_fmt yuv420p: Wide compatibility across devices and platforms

ffmpeg -i "$INPUT_FILE" \
    -c:v libx264 -preset slow -crf 22 -pix_fmt yuv420p \
    -c:a aac -b:a 192k \
    "$OUTPUT_FILE"

if [ $? -eq 0 ]; then
    echo "✅ Conversion complete! File ready for X/TikTok: $OUTPUT_FILE"
else
    echo "❌ Conversion failed."
fi
