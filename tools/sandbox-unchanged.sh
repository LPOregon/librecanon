# Exit 0 for equivalent sandbox inputs, 1 for changes, >1 for Git errors.
git diff --quiet "$1" "$2" -- . \
  ':(exclude)app/site/' \
  ':(exclude)app/vite.site.config.ts' \
  ':(exclude)app/vite.sample.config.ts' \
  ':(exclude).github/workflows/ci.yml' \
  ':(exclude).github/workflows/pages.yml'
