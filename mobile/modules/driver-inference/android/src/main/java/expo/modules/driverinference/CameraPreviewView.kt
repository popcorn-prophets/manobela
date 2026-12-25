package expo.modules.driverinference

import android.content.Context
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import androidx.camera.view.PreviewView
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView

/** Shows the module's camera while attached. The camera outlives this view. */
class CameraPreviewView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  override val shouldUseAndroidLayout = true

  private val module
    get() = appContext.registry.getModule<DriverInferenceModule>()

  internal val previewView = PreviewView(context).apply {
    // TextureView respects rounded corners and overlays.
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
    scaleType = PreviewView.ScaleType.FILL_CENTER
  }

  init {
    addView(previewView, LayoutParams(MATCH_PARENT, MATCH_PARENT))
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    module?.attachPreview(this)
  }

  override fun onDetachedFromWindow() {
    module?.detachPreview(this)
    super.onDetachedFromWindow()
  }
}
