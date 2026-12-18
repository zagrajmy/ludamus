"""What posthog-python's local evaluation says about the rollout flag.

Writes tests/fixtures/rollout-flags.json: flag definitions, spheres, and the
SDK's answer for each pair. tests/rollout.rs holds src/rollout/flag.rs to the
same answers. Run it with Django's interpreter, which has the SDK:

    .venv/bin/python laravel-rust/scripts/rollout_oracle.py [--check]

Nothing here talks to PostHog: the client gets its definitions by hand.
"""

import json
import sys
from pathlib import Path
from typing import Any

from posthog import Posthog

FIXTURE = Path(__file__).resolve().parent.parent / "tests/fixtures/rollout-flags.json"
KEY = "rust-backend"

SPHERES = [
    {"id": 1, "host": "zagrajmy.net"},
    {"id": 7, "host": "council.zagrajmy.net"},
    {"id": 8, "host": "Guild.Zagrajmy.net"},
    {"id": 12, "host": "konwent.example.org"},
    {"id": 70, "host": "ludamus.localhost:8000"},
]


def person(key: str, value: object, operator: str = "exact") -> dict[str, Any]:
    return {"key": key, "type": "person", "operator": operator, "value": value}


def flag(groups: list[dict[str, Any]], **extra: object) -> dict[str, Any]:
    return {"key": KEY, "active": True, "filters": {"groups": groups}, **extra}


def group(
    *properties: dict[str, Any], percentage: int | None = 100, **extra: object
) -> dict[str, Any]:
    return {"properties": list(properties), "rollout_percentage": percentage, **extra}


CASES = {
    "one host": flag([group(person("sphere_host", ["council.zagrajmy.net"]))]),
    "two hosts": flag(
        [group(person("sphere_host", ["council.zagrajmy.net", "konwent.example.org"]))]
    ),
    "a host as plain text": flag([group(person("sphere_host", "zagrajmy.net"))]),
    "a host in another letter case": flag(
        [group(person("sphere_host", ["GUILD.zagrajmy.NET"]))]
    ),
    "a host with a port": flag(
        [group(person("sphere_host", ["ludamus.localhost:8000"]))]
    ),
    "an id as a number": flag([group(person("sphere_id", 7))]),
    "ids as text": flag([group(person("sphere_id", ["7", "12"]))]),
    "an id is not a prefix of another": flag([group(person("sphere_id", ["70"]))]),
    "every host but one": flag(
        [group(person("sphere_host", ["zagrajmy.net"], "is_not"))]
    ),
    "hosts containing": flag([group(person("sphere_host", "ZAGRAJMY", "icontains"))]),
    "hosts not containing": flag(
        [group(person("sphere_host", "zagrajmy", "not_icontains"))]
    ),
    "no operator means exact": flag(
        [
            group(
                {
                    "key": "sphere_host",
                    "type": "person",
                    "value": ["council.zagrajmy.net"],
                }
            )
        ]
    ),
    "no percentage means everyone matched": flag(
        [group(person("sphere_host", ["council.zagrajmy.net"]), percentage=None)]
    ),
    "everyone": flag([group()]),
    "everyone, no percentage": flag([group(percentage=None)]),
    "a host or an id": flag(
        [
            group(person("sphere_host", ["council.zagrajmy.net"])),
            group(person("sphere_id", [12])),
        ]
    ),
    "a host and an id": flag(
        [
            group(
                person("sphere_host", "zagrajmy.net", "icontains"),
                person("sphere_id", [1], "is_not"),
            )
        ]
    ),
    "switched off": {**flag([group()]), "active": False},
    "no conditions": flag([]),
    "half of everyone": flag([group(percentage=50)]),
    "nobody by percentage": flag([group(percentage=0)]),
    "a variant": {
        "key": KEY,
        "active": True,
        "filters": {
            "groups": [group()],
            "multivariate": {
                "variants": [
                    {"key": "control", "rollout_percentage": 50},
                    {"key": "rust", "rollout_percentage": 50},
                ]
            },
        },
    },
    "a cohort": flag([group({"key": "id", "type": "cohort", "value": 3})]),
    "a regex": flag([group(person("sphere_host", r".*\.zagrajmy\.net", "regex"))]),
    "another property": flag([group(person("email", ["a@example.org"]))]),
    "a group flag": {
        "key": KEY,
        "active": True,
        "filters": {"groups": [group()], "aggregation_group_type_index": 0},
    },
    "experience continuity": flag([group()], ensure_experience_continuity=True),
}


def answers(definition: dict[str, Any]) -> list[object]:
    client = Posthog(
        "phc_oracle", host="http://127.0.0.1:9", send=False, sync_mode=True
    )
    client.feature_flags = [definition]
    return [
        client.get_feature_flag(
            KEY,
            f"sphere:{sphere['id']}",
            person_properties={
                "sphere_id": str(sphere["id"]),
                "sphere_host": sphere["host"],
            },
            only_evaluate_locally=True,
            send_feature_flag_events=False,
        )
        for sphere in SPHERES
    ]


def main() -> None:
    cases = [
        {"name": name, "flag": definition, "sdk": answers(definition)}
        for name, definition in CASES.items()
    ]
    text = json.dumps({"spheres": SPHERES, "cases": cases}, indent=2) + "\n"
    if "--check" in sys.argv:
        if FIXTURE.read_text() != text:
            sys.exit(f"{FIXTURE} is stale: run this script without --check")
        return
    FIXTURE.write_text(text)


if __name__ == "__main__":
    main()
