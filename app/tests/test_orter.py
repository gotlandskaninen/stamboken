"""The list of towns that the rabbit ads use (#60), built by scripts/build-orter.py."""

import json
from collections import Counter

import pytest
from utils import orter


def towns():
    return json.loads(orter.PATH.read_text(encoding="utf-8"))["towns"]


def test_known_towns():
    visby = orter.find("Visby", "Gotland")
    assert (visby.name, visby.region) == ("Visby", "Gotland")
    assert visby.lat == pytest.approx(57.6, abs=0.1)
    assert visby.lon == pytest.approx(18.3, abs=0.1)


def test_postal_code_with_and_without_space():
    town = orter.by_postal_code("623 55")
    assert town == orter.by_postal_code("62355")
    assert town.name == "Klintehamn"


@pytest.mark.parametrize("code", [None, "", "  ", "abcde", "6235", "623555", "000 00", 62355])
def test_anything_odd_is_no_town(code):
    assert orter.by_postal_code(code) is None


def test_two_towns_with_one_name_differ_by_region():
    pairs = Counter((name, region) for name, region, *_ in towns())
    assert max(pairs.values()) == 1
    assert orter.find("Kvicksund", "Södermanland") != orter.find("Kvicksund", "Västmanland")
    assert orter.find("Kvicksund", "Gotland") is None
    assert orter.find("kvicksund", "Södermanland") is None


def test_a_postal_code_is_in_one_town():
    codes = Counter(code for *_, postal_codes in towns() for code in postal_codes)
    assert max(codes.values()) == 1
    assert all(len(code) == 5 and code.isdigit() for code in codes)


def test_the_source_data_is_cleaned():
    assert all(region for _, region, *_ in towns())
    assert orter.by_postal_code("622 30").region == "Gotland"  # no county in GeoNames
    for name, *_ in towns():
        assert "Â" not in name and not name.isupper() and name[0].isupper(), name
