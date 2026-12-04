<#--
  Plantilla común de todas las páginas de acceso de GMS (iniciar sesión, registro, recuperar contraseña, verificar
  el email, vincular cuentas, errores…). Sustituye a la de «base»: a la izquierda la marca, a la derecha la tarjeta
  de cristal con el formulario de cada página. Las secciones (header, form, info, socialProviders) son las mismas
  que usa Keycloak, así que las páginas de «base» que no reescribimos funcionan tal cual.
-->
<#import "footer.ftl" as loginFooter>
<#macro registrationLayout bodyClass="" displayInfo=false displayMessage=true displayRequiredFields=false>
<!DOCTYPE html>
<html class="${properties.kcHtmlClass!}" lang="${(locale.currentLanguageTag)!'es'}">
<head>
    <meta charset="utf-8">
    <meta name="robots" content="noindex, nofollow">
    <#if properties.meta?has_content>
        <#list properties.meta?split(' ') as meta>
            <meta name="${meta?split('==')[0]}" content="${meta?split('==')[1]}"/>
        </#list>
    </#if>
    <title>${msg("loginTitle",(realm.displayName!'GMS'))}</title>
    <link rel="icon" type="image/svg+xml" href="${url.resourcesPath}/img/favicon.svg" />
    <link rel="preload" href="${url.resourcesPath}/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin />
    <#if properties.styles?has_content>
        <#list properties.styles?split(' ') as style>
            <link href="${url.resourcesPath}/${style}" rel="stylesheet" />
        </#list>
    </#if>
    <#if scripts??>
        <#list scripts as script>
            <script src="${script}" type="text/javascript"></script>
        </#list>
    </#if>
    <script type="importmap">
        { "imports": { "rfc4648": "${url.resourcesCommonPath}/vendor/rfc4648/rfc4648.js" } }
    </script>
    <script type="module">
        import { startSessionPolling } from "${url.resourcesPath}/js/authChecker.js";
        startSessionPolling("${url.ssoLoginInOtherTabsUrl?no_esc}");
    </script>
</head>

<body class="${properties.kcBodyClass!} ${bodyClass}">
<div class="${properties.kcLoginClass!}">
    <aside class="gms-brand" aria-label="GMS">
        <a class="gms-logo" href="${(client.baseUrl)!'/'}">
            <svg viewBox="0 0 32 32" width="36" height="36" aria-hidden="true" focusable="false">
                <defs><linearGradient id="gms-logo-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#5CC8FF"/><stop offset="1" stop-color="#8B7BFF"/></linearGradient></defs>
                <path d="M22.5 10.5A8 8 0 1 0 24 17h-7" fill="none" stroke="url(#gms-logo-g)" stroke-width="3.2" stroke-linecap="round"/>
                <circle cx="22.5" cy="10.5" r="2" fill="#FF7A59"/>
            </svg>
            <span>GMS</span>
        </a>
        <div class="gms-brand-copy">
            <p class="gms-kicker">${msg("gmsKicker")}</p>
            <p class="gms-claim">${msg("gmsClaimStart")} <span class="gms-gradient">${msg("gmsClaimEnd")}</span></p>
            <p class="gms-lead">${msg("gmsLead")}</p>
            <ul class="gms-points">
                <li><span class="gms-dot gms-dot-violet" aria-hidden="true"></span>${msg("gmsPoint1")}</li>
                <li><span class="gms-dot gms-dot-cyan" aria-hidden="true"></span>${msg("gmsPoint2")}</li>
                <li><span class="gms-dot gms-dot-lime" aria-hidden="true"></span>${msg("gmsPoint3")}</li>
            </ul>
        </div>
        <#if (client.baseUrl)?has_content>
            <a class="gms-back" href="${client.baseUrl}"><span aria-hidden="true">←</span> ${msg("gmsBackToApp")}</a>
        </#if>
    </aside>

    <main class="gms-main">
        <div class="${properties.kcFormCardClass!}">
            <header class="${properties.kcFormHeaderClass!}">
                <#if realm.internationalizationEnabled && locale.supported?size gt 1>
                    <nav class="gms-locale" aria-label="${msg("languages")}">
                        <#list locale.supported as l>
                            <a href="${l.url}" lang="${l.languageTag}"<#if l.languageTag == locale.currentLanguageTag> aria-current="true"</#if>>${l.languageTag?upper_case}</a>
                        </#list>
                    </nav>
                </#if>
                <h1 id="kc-page-title"><#nested "header"></h1>
                <#if displayRequiredFields>
                    <p class="gms-required-note"><span class="gms-required" aria-hidden="true">*</span> ${msg("requiredFields")}</p>
                </#if>
                <#if auth?has_content && auth.showUsername() && !auth.showResetCredentials()>
                    <#nested "show-username">
                    <div id="kc-username" class="gms-username">
                        <span class="gms-avatar" aria-hidden="true">${(auth.attemptedUsername!'?')?substring(0, 1)?upper_case}</span>
                        <span id="kc-attempted-username">${auth.attemptedUsername}</span>
                        <a id="reset-login" href="${url.loginRestartFlowUrl}">${msg("restartLoginTooltip")}</a>
                    </div>
                </#if>
            </header>

            <div id="kc-content">
                <#-- Las acciones que pide la propia aplicación no muestran el aviso de «tienes que completar…» -->
                <#if displayMessage && message?has_content && (message.type != 'warning' || !isAppInitiatedAction??)>
                    <div class="${properties.kcAlertClass!} gms-alert-${message.type}" role="<#if message.type = 'error'>alert<#else>status</#if>">
                        <#if message.type = 'success'><span class="${properties.kcFeedbackSuccessIcon!}" aria-hidden="true"></span></#if>
                        <#if message.type = 'warning'><span class="${properties.kcFeedbackWarningIcon!}" aria-hidden="true"></span></#if>
                        <#if message.type = 'error'><span class="${properties.kcFeedbackErrorIcon!}" aria-hidden="true"></span></#if>
                        <#if message.type = 'info'><span class="${properties.kcFeedbackInfoIcon!}" aria-hidden="true"></span></#if>
                        <span class="${properties.kcAlertTitleClass!}">${kcSanitize(message.summary)?no_esc}</span>
                    </div>
                </#if>

                <#nested "form">

                <#if auth?has_content && auth.showTryAnotherWayLink()>
                    <form id="kc-select-try-another-way-form" action="${url.loginAction}" method="post">
                        <input type="hidden" name="tryAnotherWay" value="on"/>
                        <button type="submit" class="gms-link-button" id="try-another-way">${msg("doTryAnotherWay")}</button>
                    </form>
                </#if>

                <#nested "socialProviders">

                <#if displayInfo>
                    <div id="kc-info" class="${properties.kcSignUpClass!}">
                        <div id="kc-info-wrapper" class="${properties.kcInfoAreaWrapperClass!}">
                            <#nested "info">
                        </div>
                    </div>
                </#if>
            </div>
            <@loginFooter.content/>
        </div>
        <p class="gms-legal">${msg("gmsLegal")}</p>
    </main>
</div>
</body>
</html>
</#macro>
