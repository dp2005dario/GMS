<#--
  Plantilla común de los correos de GMS. Tablas y estilos en línea: es lo único que respetan todos los clientes de
  correo. Sin imágenes externas (el logo es texto), así no se pide nada a ningún servidor al abrir el correo.
  Parámetros opcionales: title (titular) y button + buttonText (botón principal con el enlace).
-->
<#macro emailLayout title="" button="" buttonText="">
<!DOCTYPE html>
<html lang="${(locale.language)!'es'}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark light">
<title>${title}</title>
</head>
<body style="margin:0;padding:0;background:#0A0C11;">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:#0A0C11;">
<tr><td align="center" style="padding:32px 16px;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;">
    <tr><td style="padding:0 4px 18px;font:700 20px/1 Inter,Segoe UI,Helvetica,Arial,sans-serif;letter-spacing:0.02em;color:#ECEEF3;">
      <span style="color:#5CC8FF;">G</span><span style="color:#8B7BFF;">MS</span>
      <span style="font-weight:400;font-size:12px;color:#A7AFBF;letter-spacing:0.18em;">&nbsp;·&nbsp;GAME MANAGEMENT SYSTEM</span>
    </td></tr>
    <tr><td style="background:#121621;border:1px solid #2A2F45;border-radius:18px;padding:32px 32px 28px;font:15px/1.6 Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#C3C9D6;">
      <#if title?has_content>
        <h1 style="margin:0 0 16px;font:650 22px/1.3 Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#ECEEF3;">${title}</h1>
      </#if>
      <div style="color:#C3C9D6;">
        <#nested>
      </div>
      <#if button?has_content>
        <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:26px 0 8px;">
          <tr><td style="border-radius:12px;background:#6A58F0;">
            <a href="${button}" style="display:inline-block;padding:13px 24px;font:600 15px/1 Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#FFFFFF;text-decoration:none;border-radius:12px;">${buttonText}</a>
          </td></tr>
        </table>
        <p style="margin:18px 0 0;font-size:12px;color:#A7AFBF;">${msg("gmsEmailButtonFallback")}<br>
          <a href="${button}" style="color:#B3A8FF;word-break:break-all;">${button}</a></p>
      </#if>
    </td></tr>
    <tr><td style="padding:18px 4px 0;font:12px/1.5 Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#A7AFBF;">
      ${msg("gmsEmailFooter")}
    </td></tr>
  </table>
</td></tr>
</table>
</body>
</html>
</#macro>
