"""Reglas de LiveOps, sin base de datos (se prueban de forma aislada).

- Límites duros (min/max): fuera de ellos el cambio se rechaza.
- Corredor seguro (safe_min/safe_max): fuera de él el cambio necesita motivo y una segunda persona.
- Parámetros críticos: cualquier cambio necesita doble llave.
"""

from dataclasses import dataclass, field

from app.models import ConfigParameter


@dataclass
class Evaluation:
    values: dict
    changes: dict = field(default_factory=dict)
    errors: dict[str, str] = field(default_factory=dict)
    approval_reasons: list[str] = field(default_factory=list)

    @property
    def needs_approval(self) -> bool:
        return bool(self.approval_reasons)


def effective_values(parameters: list[ConfigParameter], stored: dict | None) -> dict:
    """Valores que ve el juego: los guardados en la versión activa o, si faltan, los de por defecto."""
    stored = stored or {}
    return {p.key: stored.get(p.key, p.default_value) for p in parameters}


def evaluate(parameters: list[ConfigParameter], current: dict, requested: dict) -> Evaluation:
    by_key = {p.key: p for p in parameters}
    result = Evaluation(values=dict(current))
    for key, value in requested.items():
        param = by_key.get(key)
        if param is None:
            result.errors[key] = "parámetro desconocido"
            continue
        if param.type == "boolean":
            if not isinstance(value, bool):
                result.errors[key] = "debe ser verdadero o falso"
                continue
        else:
            if isinstance(value, bool) or not isinstance(value, int | float):
                result.errors[key] = "debe ser un número"
                continue
            if param.min_value is not None and value < param.min_value:
                result.errors[key] = f"por debajo del mínimo ({_fmt(param.min_value)})"
                continue
            if param.max_value is not None and value > param.max_value:
                result.errors[key] = f"por encima del máximo ({_fmt(param.max_value)})"
                continue
        previous = current.get(key)
        if previous == value:
            continue
        result.values[key] = value
        result.changes[key] = {"from": previous, "to": value}
        if param.critical:
            result.approval_reasons.append(f"«{param.label}» es crítico")
        elif param.type == "number" and not _in_corridor(param, value):
            result.approval_reasons.append(f"«{param.label}» sale del corredor seguro")
    return result


def _in_corridor(param: ConfigParameter, value: float) -> bool:
    low = param.safe_min if param.safe_min is not None else float("-inf")
    high = param.safe_max if param.safe_max is not None else float("inf")
    return low <= value <= high


def _fmt(n: float) -> str:
    return str(int(n)) if float(n).is_integer() else str(n)
