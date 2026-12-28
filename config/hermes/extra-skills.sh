#!/command/with-contenv sh
# Adds Hermes's optional skills to the built-in ones, at every start of a container (ADR-0012).
# Hermes ignores this setting in our read-only config.yaml, so it has to be in its own.
# Skills we do not want are listed in config.yaml under `skills.disabled`.
from=/opt/hermes/optional-skills
dirs=
for kind in communication creative data-science finance productivity research social-media; do
  dirs="$dirs${dirs:+, }\"$from/$kind\""
done
/command/s6-setuidgid hermes /opt/hermes/.venv/bin/hermes config set skills.external_dirs "[$dirs]" ||
  echo "Could not add the optional skills. The built-in ones still work."
