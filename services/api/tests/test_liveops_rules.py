from app import liveops
from app.models import ConfigParameter


def param(**kw):
    defaults = {
        "key": "p",
        "label": "P",
        "type": "number",
        "min_value": 0,
        "max_value": 100,
        "safe_min": 20,
        "safe_max": 60,
        "default_value": 40,
        "critical": False,
    }
    return ConfigParameter(**(defaults | kw))


def test_unchanged_values_are_not_changes():
    result = liveops.evaluate([param()], {"p": 40}, {"p": 40})
    assert result.changes == {} and not result.needs_approval


def test_corridor_edges_are_safe():
    assert not liveops.evaluate([param()], {"p": 40}, {"p": 60}).needs_approval
    assert liveops.evaluate([param()], {"p": 40}, {"p": 60.1}).needs_approval


def test_effective_values_fill_new_parameters_with_defaults():
    params = [param(key="a"), param(key="b", default_value=7)]
    assert liveops.effective_values(params, {"a": 50}) == {"a": 50, "b": 7}
