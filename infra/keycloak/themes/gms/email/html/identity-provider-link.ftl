<#import "template.ftl" as layout>
<@layout.emailLayout title=msg("gmsIdpLinkTitle", identityProviderDisplayName) button=link buttonText=msg("gmsIdpLinkButton")>
${kcSanitize(msg("identityProviderLinkBodyHtml", identityProviderDisplayName, realmName, identityProviderContext.username, link, linkExpiration, linkExpirationFormatter(linkExpiration)))?no_esc}
</@layout.emailLayout>
