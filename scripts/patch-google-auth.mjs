import fs from 'node:fs'
import path from 'node:path'

const pluginPath = path.resolve('node_modules/@southdevs/capacitor-google-auth/android/src/main/java/com/codetrixstudio/capacitor/GoogleAuth/GoogleAuth.java')

if (!fs.existsSync(pluginPath)) {
  throw new Error(`Google auth plugin source not found at ${pluginPath}. Run npm install first.`)
}

let source = fs.readFileSync(pluginPath, 'utf8')

const fieldNeedle = '  private GoogleSignInClient googleSignInClient;\n'
const fieldReplacement = `${fieldNeedle}  private String requestedScopeString = "oauth2:profile email";\n`
if (!source.includes('private String requestedScopeString')) {
  source = source.replace(fieldNeedle, fieldReplacement)
}

const scopeNeedle = `  public void loadSignInClient (String clientId, boolean forceCodeForRefreshToken, String[] scopeArray) {\n    GoogleSignInOptions.Builder googleSignInBuilder = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)\n`
const scopeReplacement = `  public void loadSignInClient (String clientId, boolean forceCodeForRefreshToken, String[] scopeArray) {\n    requestedScopeString = "oauth2:" + String.join(" ", scopeArray).trim();\n    if (requestedScopeString.equals("oauth2:")) {\n      requestedScopeString = "oauth2:profile email";\n    }\n\n    GoogleSignInOptions.Builder googleSignInBuilder = new GoogleSignInOptions.Builder(GoogleSignInOptions.DEFAULT_SIGN_IN)\n`
if (!source.includes('requestedScopeString = "oauth2:" + String.join')) {
  source = source.replace(scopeNeedle, scopeReplacement)
}

const idTokenNeedle = `      .requestIdToken(clientId)\n      .requestEmail();`
const idTokenReplacement = `      .requestEmail();\n\n    if (clientId != null && !clientId.trim().isEmpty() && !clientId.equals("Your Web Client Key")) {\n      googleSignInBuilder.requestIdToken(clientId);\n    }`
source = source.replace(idTokenNeedle, idTokenReplacement)
source = source.replace('if (clientId != null && !clientId.trim().isEmpty()) {\n      googleSignInBuilder.requestIdToken(clientId);', 'if (clientId != null && !clientId.trim().isEmpty() && !clientId.equals("Your Web Client Key")) {\n      googleSignInBuilder.requestIdToken(clientId);')

const serverAuthNeedle = `    if (forceCodeForRefreshToken) {\n      googleSignInBuilder.requestServerAuthCode(clientId, true);\n    }`
const serverAuthReplacement = `    if (forceCodeForRefreshToken && clientId != null && !clientId.trim().isEmpty() && !clientId.equals("Your Web Client Key")) {\n      googleSignInBuilder.requestServerAuthCode(clientId, true);\n    }`
source = source.replace(serverAuthNeedle, serverAuthReplacement)
source = source.replace('if (forceCodeForRefreshToken && clientId != null && !clientId.trim().isEmpty()) {\n      googleSignInBuilder.requestServerAuthCode(clientId, true);', 'if (forceCodeForRefreshToken && clientId != null && !clientId.trim().isEmpty() && !clientId.equals("Your Web Client Key")) {\n      googleSignInBuilder.requestServerAuthCode(clientId, true);')

const tokenNeedle = '    AccountManagerFuture<Bundle> future = manager.getAuthToken(account, "oauth2:profile email", null, false, null, null);'
const tokenReplacement = '    AccountManagerFuture<Bundle> future = manager.getAuthToken(account, requestedScopeString, null, false, null, null);'
source = source.replace(tokenNeedle, tokenReplacement)

fs.writeFileSync(pluginPath, source)
console.log('Patched @southdevs/capacitor-google-auth Android scope handling.')
