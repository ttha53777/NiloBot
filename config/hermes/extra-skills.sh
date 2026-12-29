#!/command/with-contenv sh
# Adds some of Hermes's optional skills to the built-in ones, at every start of a container (ADR-0012).
# Hermes ignores this setting in our read-only config.yaml, so it has to be in its own.
# Only the ones listed here are added. Built-in ones we do not want are in config.yaml under
# `skills.disabled`.
from=/opt/hermes/optional-skills
dirs=
for skill in \
  communication/one-three-one-rule \
  creative/concept-diagrams \
  creative/creative-ideation \
  creative/impeccable \
  creative/simple-english \
  creative/sketch \
  creative/social-media-content-calendar \
  finance/3-statement-model \
  finance/comps-analysis \
  finance/dcf-model \
  finance/excel-author \
  finance/pptx-author \
  productivity/decision-questionnaire \
  research/rss-feeds \
  social-media/reddit-reading; do
  dirs="$dirs${dirs:+, }\"$from/$skill\""
done
/command/s6-setuidgid hermes /opt/hermes/.venv/bin/hermes config set skills.external_dirs "[$dirs]" ||
  echo "Could not add the optional skills. The built-in ones still work."
