import pytest
from pydantic import ValidationError

from ludamus.pacts.cover_designs import CoverDesignData
from tests.unit.cover_design_fakes import DesignBuilder


def test_accepts_images_numbered_from_zero_without_gaps():
    fields = DesignBuilder().with_photo(0).with_image(1).fields()

    design = CoverDesignData.model_validate(fields)

    assert design.asset_positions() == [0, 1]


@pytest.mark.parametrize(
    "builder",
    (
        pytest.param(DesignBuilder().with_photo(0).with_image(0), id="one-image-twice"),
        pytest.param(DesignBuilder().with_photo(0).with_image(2), id="a-gap"),
        pytest.param(DesignBuilder().with_image(1), id="not-from-zero"),
    ),
)
def test_refuses_images_that_do_not_count_up_from_zero(builder):
    fields = builder.fields()

    with pytest.raises(ValidationError, match="positions"):
        CoverDesignData.model_validate(fields)


def test_refuses_a_palette_the_designer_does_not_have():
    fields = DesignBuilder().fields()
    fields["pattern"]["palette"] = "neon"

    with pytest.raises(ValidationError, match="palette"):
        CoverDesignData.model_validate(fields)
