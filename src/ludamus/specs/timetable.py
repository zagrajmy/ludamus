"""Business invariants for the timetable grid."""

from __future__ import annotations

from collections import defaultdict
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from ludamus.pacts.venues import SpaceDTO

TIMETABLE_ROOM_PAGE_SIZE = 5
TIMETABLE_SLOT_MINUTES = 60
TIMETABLE_SNAP_MINUTES = 5


def walk_tree(nodes: list[SpaceDTO]) -> list[tuple[SpaceDTO, int]]:
    # Pre-order (node, depth). The grid's leaves, the picker's options and the
    # ancestor walk all read off this one traversal; a node whose parent_id
    # names nothing never gets walked, so unreachable rows stay out of all
    # three.
    children: dict[int | None, list[SpaceDTO]] = defaultdict(list)
    for node in nodes:
        children[node.parent_id].append(node)

    walked: list[tuple[SpaceDTO, int]] = []

    def walk(node: SpaceDTO, depth: int) -> None:
        walked.append((node, depth))
        for kid in children.get(node.pk, []):
            walk(kid, depth + 1)

    for root in children.get(None, []):
        walk(root, 0)
    return walked


def leaves(walked: list[tuple[SpaceDTO, int]]) -> list[SpaceDTO]:
    parent_pks = {node.parent_id for node, _ in walked}
    return [node for node, _ in walked if node.pk not in parent_pks]


def leaf_space_pks(nodes: list[SpaceDTO]) -> set[int]:
    """List the spaces a session can be placed in: the ones without children."""
    return {space.pk for space in leaves(walk_tree(nodes))}
