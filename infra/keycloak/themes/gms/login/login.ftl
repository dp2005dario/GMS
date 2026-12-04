<#--
  Iniciar sesión. Primero los proveedores (con su logo oficial) y después email y contraseña.
  Solo se ven los proveedores activados: sync.sh los activa cuando su client secret está en infra/.env.
-->
<#import "template.ftl" as layout>
<#import "gms-logos.ftl" as logos>
<@layout.registrationLayout displayMessage=!messagesPerField.existsError('username','password') displayInfo=realm.password && realm.registrationAllowed && !registrationDisabled??; section>
    <#if section = "header">
        ${msg("loginAccountTitle")}
    <#elseif section = "form">
        <p class="gms-subtitle">${msg("gmsLoginSubtitle")}</p>
        <#if social?? && social.providers?has_content>
            <@logos.providers list=social.providers/>
            <#if realm.password><p class="gms-divider"><span>${msg("gmsOrWithEmail")}</span></p></#if>
        </#if>
        <#if realm.password>
            <form id="kc-form-login" class="gms-form" onsubmit="login.disabled = true; return true;" action="${url.loginAction}" method="post" novalidate>
                <#if !usernameHidden??>
                    <div class="gms-group">
                        <label for="username" class="gms-label"><#if !realm.loginWithEmailAllowed>${msg("username")}<#elseif !realm.registrationEmailAsUsername>${msg("usernameOrEmail")}<#else>${msg("email")}</#if></label>
                        <input id="username" class="gms-input" name="username" value="${(login.username!'')}" type="email" autofocus autocomplete="username" dir="ltr"
                               <#if messagesPerField.existsError('username','password')>aria-invalid="true" aria-describedby="input-error"</#if>/>
                        <#if messagesPerField.existsError('username','password')>
                            <span id="input-error" class="gms-field-error" aria-live="polite">${kcSanitize(messagesPerField.getFirstError('username','password'))?no_esc}</span>
                        </#if>
                    </div>
                </#if>

                <div class="gms-group">
                    <div class="gms-label-row">
                        <label for="password" class="gms-label">${msg("password")}</label>
                        <#if realm.resetPasswordAllowed>
                            <a class="gms-small-link" href="${url.loginResetCredentialsUrl}">${msg("doForgotPassword")}</a>
                        </#if>
                    </div>
                    <div class="gms-input-group" dir="ltr">
                        <input id="password" class="gms-input" name="password" type="password" autocomplete="current-password"
                               <#if messagesPerField.existsError('username','password')>aria-invalid="true"</#if>/>
                        <button class="gms-eye-button" type="button" aria-label="${msg("showPassword")}" aria-controls="password" data-password-toggle
                                data-icon-show="${properties.kcFormPasswordVisibilityIconShow!}" data-icon-hide="${properties.kcFormPasswordVisibilityIconHide!}"
                                data-label-show="${msg('showPassword')}" data-label-hide="${msg('hidePassword')}">
                            <i class="${properties.kcFormPasswordVisibilityIconShow!}" aria-hidden="true"></i>
                        </button>
                    </div>
                    <#if usernameHidden?? && messagesPerField.existsError('username','password')>
                        <span id="input-error" class="gms-field-error" aria-live="polite">${kcSanitize(messagesPerField.getFirstError('username','password'))?no_esc}</span>
                    </#if>
                </div>

                <#if realm.rememberMe && !usernameHidden??>
                    <label class="gms-check">
                        <input class="gms-check-input" id="rememberMe" name="rememberMe" type="checkbox"<#if login.rememberMe??> checked</#if>>
                        <span>${msg("rememberMe")}</span>
                    </label>
                </#if>

                <input type="hidden" id="id-hidden-input" name="credentialId" <#if auth.selectedCredential?has_content>value="${auth.selectedCredential}"</#if>/>
                <button class="gms-button gms-button-primary gms-button-block gms-button-large" name="login" id="kc-login" type="submit">${msg("doLogIn")}</button>
            </form>
        </#if>
        <script type="module" src="${url.resourcesPath}/js/passwordVisibility.js"></script>
    <#elseif section = "info">
        <#if realm.password && realm.registrationAllowed && !registrationDisabled??>
            <p id="kc-registration">${msg("noAccount")} <a href="${url.registrationUrl}">${msg("doRegister")}</a></p>
        </#if>
    </#if>
</@layout.registrationLayout>
