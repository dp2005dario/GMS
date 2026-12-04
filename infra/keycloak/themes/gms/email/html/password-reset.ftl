<#import "template.ftl" as layout>
<@layout.emailLayout title=msg("gmsPasswordResetTitle") button=link buttonText=msg("gmsPasswordResetButton")>
${kcSanitize(msg("passwordResetBodyHtml", link, linkExpiration, realmName, linkExpirationFormatter(linkExpiration)))?no_esc}
</@layout.emailLayout>
