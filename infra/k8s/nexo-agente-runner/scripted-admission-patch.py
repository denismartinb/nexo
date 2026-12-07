import json
import re
import sys
from pathlib import Path


def unique(items, label):
    if len(items) != 1:
        raise SystemExit(f"Se esperaba una entrada para {label}; revisar manualmente.")
    return items[0]


source = (Path(__file__).resolve().parents[2] / "terraform/cluster/runner.tf").read_text()
rules = [
    {"expression": json.loads(expression), "message": json.loads(message)}
    for expression, message in re.findall(
        r'^\s*\{ expression = ("(?:[^"\\]|\\.)*"), message = ("(?:[^"\\]|\\.)*") \},$',
        source,
        re.MULTILINE,
    )
]
options = ", 'NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE', 'NEXO_COLLECTION_PREFIX'"
allowlist = unique([rule for rule in rules if options in rule["expression"]], "allowlist del source")
guard = unique([rule for rule in rules if rule["message"].startswith("Scripted remoto")], "regla scripted del source")
policy = json.load(sys.stdin)
spec = policy["spec"]
if (
    policy["metadata"]["name"] != "nexo-agente-runner-jobs"
    or spec["matchConstraints"]["namespaceSelector"]["matchLabels"].get("kubernetes.io/metadata.name")
    != "nexo-agente-runner"
    or spec["failurePolicy"] != "Fail"
):
    raise SystemExit("La política no corresponde al Runner aislado.")

validations = spec["validations"]
index, current = unique(
    [(i, rule) for i, rule in enumerate(validations) if rule["message"] == allowlist["message"]],
    "allowlist viva",
)
previous = allowlist["expression"].replace(options, "")
if current["expression"] not in (previous, allowlist["expression"]):
    raise SystemExit("La allowlist viva difiere del source y de su variante anterior; no reemplazar.")

patch = []
if current["expression"] == previous:
    patch.append({"op": "replace", "path": f"/spec/validations/{index}/expression", "value": allowlist["expression"]})
guards = [rule for rule in validations if rule["message"] == guard["message"] or "'scripted'" in rule["expression"]]
if guards and guards != [guard]:
    raise SystemExit("La regla scripted viva difiere del source; no reemplazar.")
if not guards:
    patch.append({"op": "add", "path": "/spec/validations/-", "value": guard})
if patch:
    patch.insert(0, {"op": "test", "path": "/metadata/resourceVersion", "value": policy["metadata"]["resourceVersion"]})
print(json.dumps(patch))
