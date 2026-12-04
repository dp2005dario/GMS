<#import "template.ftl" as layout>
<@layout.emailLayout title=msg("gmsEmailVerificationTitle") button=link buttonText=msg("gmsEmailVerificationButton")>
${kcSanitize(msg("emailVerificationBodyHtml", link, linkExpiration, realmName, linkExpirationFormatter(linkExpiration)))?no_esc}
</@layout.emailLayout>
