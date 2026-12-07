"""Correo de la API: invitaciones al equipo y avisos de la cadena de entrega del museo.

El mismo SMTP que Keycloak: Mailpit en local, uno gratuito en producción.

Sin `GMS_SMTP_HOST` no se envía nada: la invitación se comparte con su enlace, como siempre.
"""

import html
import smtplib
from email.message import EmailMessage

import anyio

from app.config import settings


def enabled() -> bool:
    return bool(settings.smtp_host)


def invitation_message(
    *, to: str, studio: str, inviter: str, role_label: str, url: str, task: str | None, until: str | None
) -> EmailMessage:
    """Correo de invitación en texto y HTML (tablas y estilos en línea, sin imágenes externas: como el tema de 6.2)."""
    msg = EmailMessage()
    msg["Subject"] = f"{inviter} te invita a {studio} en GMS"
    msg["From"] = settings.smtp_from
    msg["To"] = to
    lines = [f"{inviter} te invita a unirte a {studio} en GMS como {role_label.lower()}."]
    if task:
        lines.append(f"Encargo: {task}.")
    if until:
        lines.append(f"Tu acceso dura {until}.")
    lines += [
        "",
        "Abre este enlace para aceptar (es de un solo uso):",
        url,
        "",
        "Si no esperabas este correo, ignóralo.",
    ]
    msg.set_content("\n".join(lines))
    e = html.escape
    extra = "".join(
        f'<p style="margin:0 0 8px;color:#A7AFBF;font-size:14px">{e(t)}</p>'
        for t in ([f"Encargo: {task}"] if task else []) + ([f"Acceso {until}"] if until else [])
    )
    msg.add_alternative(
        f"""<!DOCTYPE html><html lang="es"><body style="margin:0;background:#0A0C11;font-family:Inter,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0A0C11;padding:32px 0">
<tr><td align="center"><table role="presentation" width="520" cellpadding="0" cellspacing="0"
 style="background:#12151D;border:1px solid #262B38;border-radius:16px;padding:32px">
<tr><td style="color:#ECEEF3;font-size:13px;letter-spacing:.08em;text-transform:uppercase">GMS · {e(studio)}</td></tr>
<tr><td style="padding:16px 0 8px;color:#ECEEF3;font-size:20px;font-weight:600">
 {e(inviter)} te invita al equipo</td></tr>
<tr><td><p style="margin:0 0 8px;color:#C3C9D6;font-size:15px">Entrarás como <b>{e(role_label.lower())}</b>.</p>
{extra}</td></tr>
<tr><td style="padding:20px 0"><a href="{e(url)}" style="display:inline-block;background:#6A58F0;color:#FFFFFF;
 font-size:14px;font-weight:600;text-decoration:none;padding:12px 20px;border-radius:10px">Aceptar la invitación</a>
</td></tr>
<tr><td style="color:#A7AFBF;font-size:13px">El enlace es de un solo uso. Si el botón no funciona, copia esto:<br>
<span style="color:#C3C9D6;word-break:break-all">{e(url)}</span></td></tr>
<tr><td style="padding-top:20px;color:#A7AFBF;font-size:12px">Si no esperabas este correo, ignóralo.</td></tr>
</table></td></tr></table></body></html>""",
        subtype="html",
    )
    return msg


def stage_message(*, to: str, studio: str, asset: str, done: str, stage: str, by: str, url: str) -> EmailMessage:
    """Aviso de la cadena de entrega: «Espada rúnica: Modelado aprobado, te toca Texturas»."""
    msg = EmailMessage()
    msg["Subject"] = f"{asset}: te toca «{stage}»"
    msg["From"] = settings.smtp_from
    msg["To"] = to
    msg.set_content(
        f"{by} aprobó «{done}» de {asset} en {studio}.\n"
        f"La siguiente fase es «{stage}» y la llevas tú.\n\nÁbrelo en GMS: {url}\n"
    )
    e = html.escape
    msg.add_alternative(
        f"""<!DOCTYPE html><html lang="es"><body style="margin:0;background:#0A0C11;font-family:Inter,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0A0C11;padding:32px 0">
<tr><td align="center"><table role="presentation" width="520" cellpadding="0" cellspacing="0"
 style="background:#12151D;border:1px solid #262B38;border-radius:16px;padding:32px">
<tr><td style="color:#ECEEF3;font-size:13px;letter-spacing:.08em;text-transform:uppercase">GMS · {e(studio)}</td></tr>
<tr><td style="padding:16px 0 8px;color:#ECEEF3;font-size:20px;font-weight:600">
{e(asset)}: te toca «{e(stage)}»</td></tr>
<tr><td><p style="margin:0 0 8px;color:#C3C9D6;font-size:15px">{e(by)} aprobó «{e(done)}». La siguiente fase la
 llevas tú.</p></td></tr>
<tr><td style="padding:20px 0"><a href="{e(url)}" style="display:inline-block;background:#6A58F0;color:#FFFFFF;
 font-size:14px;font-weight:600;text-decoration:none;padding:12px 20px;border-radius:10px">Abrir el museo</a>
</td></tr></table></td></tr></table></body></html>""",
        subtype="html",
    )
    return msg


def _send(msg: EmailMessage) -> None:
    with smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10) as smtp:
        if settings.smtp_starttls:
            smtp.starttls()
        if settings.smtp_user:
            smtp.login(settings.smtp_user, settings.smtp_password or "")
        smtp.send_message(msg)


async def send(msg: EmailMessage) -> None:
    await anyio.to_thread.run_sync(_send, msg)
