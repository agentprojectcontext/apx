package dev.apx.link

import android.util.Base64
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.KeyFactory
import java.security.SecureRandom
import java.security.Signature
import java.security.spec.X509EncodedKeySpec

class ApxGoogleLinkModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ApxGoogleLink")
    Function("deviceToken") {
      val bytes = ByteArray(32)
      SecureRandom().nextBytes(bytes)
      "apxd_" + Base64.encodeToString(bytes, Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
    }
    AsyncFunction("verify") { key: String, statement: String, signature: String ->
      val spec = X509EncodedKeySpec(Base64.decode(key, Base64.NO_WRAP))
      Signature.getInstance("SHA256withECDSA").run {
        initVerify(KeyFactory.getInstance("EC").generatePublic(spec))
        update(statement.toByteArray(Charsets.UTF_8))
        verify(Base64.decode(signature, Base64.NO_WRAP))
      }
    }
    AsyncFunction("identify") Coroutine { clientId: String ->
      val activity = requireNotNull(appContext.currentActivity)
      val request = GetCredentialRequest.Builder()
        .addCredentialOption(GetSignInWithGoogleOption.Builder(clientId).build())
        .build()
      val result = try {
        CredentialManager.create(activity).getCredential(activity, request)
      } catch (_: GetCredentialCancellationException) {
        return@Coroutine null
      }
      val credential = result.credential as CustomCredential
      require(credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL)
      GoogleIdTokenCredential.createFrom(credential.data).idToken
    }
  }
}
