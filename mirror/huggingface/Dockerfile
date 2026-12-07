# A trymy.poop.skin mirror as a Hugging Face Docker Space. The Space holds this file, README.md and a copy of
# ../deno/main.ts (mirror/new-link.mjs puts them there).
FROM denoland/deno:latest
WORKDIR /app
COPY main.ts .
ENV PORT=7860 TRUST_FORWARDED=1 DENO_DIR=/tmp/deno-dir
EXPOSE 7860
USER 1000
CMD ["deno", "run", "--allow-net", "--allow-env", "main.ts"]
