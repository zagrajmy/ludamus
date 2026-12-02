from types import SimpleNamespace

from ludamus.pacts.cover_designs import CoverDesignData
from ludamus.pacts.errors import NotFoundError


class DesignBuilder:
    """Builds the fields of a cover design whose images sit at given positions."""

    def __init__(self):
        self._photo = None
        self._images = []

    def with_photo(self, asset):
        self._photo = {"asset": asset, "name": "hall.png", "x": 0.5, "y": 0.5}
        return self

    def with_image(self, asset):
        self._images.append(
            {
                "kind": "image",
                "asset": asset,
                "name": "logo.png",
                "plate": False,
                "size": 1,
                "x": 0,
                "y": 0,
            }
        )
        return self

    def fields(self):
        return {
            "version": 1,
            "backdrop": "photo",
            "pattern": {
                "amount": 0.4,
                "angle": 0,
                "custom": {"accent": "#f85a3c", "ground": "#f2ede8"},
                "density": 4.6,
                "palette": "hall",
                "pattern": "dice",
                "seed": 1,
            },
            "photo": self._photo,
            "layers": self._images,
        }

    def build(self):
        return CoverDesignData.model_validate(self.fields())


def uploads(*names):
    return [SimpleNamespace(name=name) for name in names]


class FakeCoverDesigns:
    def __init__(self, *, listed=(), assets=None, sphere=None):
        self.created = []
        self.listed = list(listed)
        self.assets = assets or {}
        self.sphere = sphere

    def create(self, *, event_id, data, preview, assets):
        self.created.append((event_id, data, preview.name, [a.name for a in assets]))
        return len(self.created)

    def latest_per_event(self, *, sphere_id, limit):
        return [row for row in self.listed if sphere_id == self.sphere][:limit]

    def read_asset(self, *, sphere_id, design_id, position):
        try:
            return self.assets[sphere_id, design_id, position]
        except KeyError as error:
            raise NotFoundError from error
