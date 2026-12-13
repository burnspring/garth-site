#!/usr/bin/env bash
# Transcribe narration lines with Amazon Transcribe and print each beside the
# script, with the words it was unsure of. The generative voice garbles a word
# now and then ("Kubernetes" once came out as "Coup Bernetti's"); a word heard
# wrong here is one to re-voice (build.sh voice ID) and check again.
#
#   TRANSCRIBE_BUCKET=my-bucket video/check-voice.sh [ID ...]
#
# The bucket holds each line's audio for the length of the job, then loses it.
# Names (Garth, Toft) and "main" score low without being wrong.
set -euo pipefail
cd "$(dirname "$0")"
: "${TRANSCRIBE_BUCKET:?set TRANSCRIBE_BUCKET to an S3 bucket Transcribe may read}"
REGION="${AWS_REGION:-us-east-1}"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
ids="${*:-$(cut -f1 narration.tsv)}"
for id in $ids; do
  ffmpeg -hide_banner -loglevel error -y -i "audio/$id.mp3" -ac 1 -ar 16000 "$work/$id.wav"
  aws s3 cp --quiet "$work/$id.wav" "s3://$TRANSCRIBE_BUCKET/check-voice/$id.wav"
  aws transcribe start-transcription-job --region "$REGION" --transcription-job-name "cv-$id-$$" --language-code en-US \
    --media "MediaFileUri=s3://$TRANSCRIBE_BUCKET/check-voice/$id.wav" >/dev/null
done
for id in $ids; do
  for _ in $(seq 90); do
    st=$(aws transcribe get-transcription-job --region "$REGION" --transcription-job-name "cv-$id-$$" --query TranscriptionJob.TranscriptionJobStatus --output text)
    [ "$st" = COMPLETED ] || [ "$st" = FAILED ] && break; sleep 4
  done
  aws transcribe get-transcription-job --region "$REGION" --transcription-job-name "cv-$id-$$" \
    --query TranscriptionJob.Transcript.TranscriptFileUri --output text | xargs curl -s >"$work/$id.json"
  aws transcribe delete-transcription-job --region "$REGION" --transcription-job-name "cv-$id-$$"
  aws s3 rm --quiet "s3://$TRANSCRIBE_BUCKET/check-voice/$id.wav"
  python3 -I - "$id" "$work/$id.json" <<'PY'
import json, sys
id, p = sys.argv[1:]
d = json.load(open(p))
heard = d["results"]["transcripts"][0]["transcript"]
low = [f"{i['alternatives'][0]['content']}({float(i['alternatives'][0]['confidence']):.2f})"
       for i in d["results"]["items"] if i["type"] == "pronunciation" and float(i["alternatives"][0]["confidence"]) < 0.75]
print(f"{id} heard: {heard}\n   unsure: {' '.join(low) or '-'}")
PY
done
