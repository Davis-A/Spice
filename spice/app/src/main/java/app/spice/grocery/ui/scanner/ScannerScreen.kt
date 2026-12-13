package app.spice.grocery.ui.scanner

import app.spice.grocery.sync.Invite
import android.Manifest
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.FlashlightOff
import androidx.compose.material.icons.filled.FlashlightOn
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.navigation.NavController
import app.spice.grocery.SpiceApp
import app.spice.grocery.ui.theme.roboto
import kotlinx.coroutines.launch
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Offline barcode scanner: CameraX preview + ZXing decoding.
 * [linkToName] != null → link the code to that catalogue item (from Item Edit); otherwise hand it to the main screen.
 */
@Composable
fun ScannerRoute(
    nav: NavController,
    app: SpiceApp,
    linkToName: String?,
    onScanned: (String, String) -> Unit,
    /** Scanning a sync invite QR code instead of a product barcode (SYNC.md, "Signing in"). */
    inviteMode: Boolean = false,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var granted by remember {
        mutableStateOf(ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED)
    }
    var denied by remember { mutableStateOf(false) }
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        granted = ok; denied = !ok
    }
    LaunchedEffect(Unit) { if (!granted) launcher.launch(Manifest.permission.CAMERA) }

    val fired = remember { AtomicBoolean(false) }
    var notInvite by remember { mutableStateOf(false) }
    fun handle(code: String, format: String) {
        if (!fired.compareAndSet(false, true)) return
        if (inviteMode) {
            val invite = Invite.parse(code)
            if (invite == null) {
                // Some other code: say so, and keep looking.
                notInvite = true
                scope.launch { kotlinx.coroutines.delay(1500); notInvite = false; fired.set(false) }
            } else {
                nav.popBackStack()
                app.sync.pendingInvite.value = invite
            }
            return
        }
        scope.launch {
            if (linkToName != null) {
                app.repo.linkBarcode(code, format, linkToName)
            } else {
                onScanned(code, format)
            }
            nav.popBackStack()
        }
    }

    var camera by remember { mutableStateOf<Camera?>(null) }
    var torch by remember { mutableStateOf(false) }

    Box(Modifier.fillMaxSize().background(Color.Black)) {
        if (granted) {
            CameraPreview(onCamera = { camera = it }, onCode = ::handle)
            // Viewfinder
            Box(
                Modifier
                    .align(Alignment.Center)
                    .size(width = 280.dp, height = if (inviteMode) 280.dp else 180.dp)
                    .border(3.dp, Color.White.copy(alpha = 0.9f), RoundedCornerShape(16.dp)),
            )
        } else {
            Column(Modifier.align(Alignment.Center).padding(32.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    if (denied) "Camera permission is needed to scan barcodes" else "Waiting for camera permission…",
                    style = roboto(16.sp, FontWeight.Normal, Color.White),
                )
                if (denied) {
                    Spacer(Modifier.height(12.dp))
                    TextButton(onClick = { launcher.launch(Manifest.permission.CAMERA) }) { Text("Try again", color = Color(0xFF56B8AD)) }
                }
            }
        }
        Row(
            Modifier.fillMaxWidth().windowInsetsPadding(WindowInsets.statusBars).height(56.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconButton(onClick = { nav.popBackStack() }) { Icon(Icons.AutoMirrored.Filled.ArrowBack, "Back", tint = Color.White) }
            Text(
                when {
                    inviteMode -> "Scan Invite"
                    linkToName != null -> "Scan a barcode for $linkToName"
                    else -> "Scan Barcode"
                },
                style = roboto(20.sp, FontWeight.Medium, Color.White), modifier = Modifier.weight(1f),
                maxLines = 1,
            )
            if (granted && camera?.cameraInfo?.hasFlashUnit() == true) {
                IconButton(onClick = { torch = !torch; camera?.cameraControl?.enableTorch(torch) }) {
                    Icon(if (torch) Icons.Default.FlashlightOff else Icons.Default.FlashlightOn, "Torch", tint = Color.White)
                }
            }
        }
        Text(
            when {
                notInvite -> "That isn't a Spice invite"
                inviteMode -> "Point the camera at the invite's QR code"
                else -> "Point the camera at a barcode"
            },
            style = roboto(14.sp, FontWeight.Normal, Color.White.copy(alpha = 0.85f)),
            modifier = Modifier.align(Alignment.BottomCenter).windowInsetsPadding(WindowInsets.navigationBars).padding(bottom = 32.dp),
        )
    }
}

@androidx.annotation.OptIn(androidx.camera.core.ExperimentalGetImage::class)
@Composable
private fun CameraPreview(onCamera: (Camera) -> Unit, onCode: (String, String) -> Unit) {
    val context = LocalContext.current
    val lifecycleOwner = LocalLifecycleOwner.current
    val previewView = remember { PreviewView(context).apply { scaleType = PreviewView.ScaleType.FILL_CENTER } }
    val executor = remember { Executors.newSingleThreadExecutor() }
    val mainExecutor = remember { ContextCompat.getMainExecutor(context) }
    val decoder = remember { BarcodeDecoder() }
    DisposableEffect(lifecycleOwner) {
        val providerFuture = ProcessCameraProvider.getInstance(context)
        var provider: ProcessCameraProvider? = null
        providerFuture.addListener({
            val p = providerFuture.get().also { provider = it }
            val preview = Preview.Builder().build().also { it.surfaceProvider = previewView.surfaceProvider }
            val analysis = ImageAnalysis.Builder()
                .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
                // More pixels per module than the 640×480 default, for small or distant codes.
                .setResolutionSelector(
                    androidx.camera.core.resolutionselector.ResolutionSelector.Builder()
                        .setResolutionStrategy(
                            androidx.camera.core.resolutionselector.ResolutionStrategy(
                                android.util.Size(1280, 720),
                                androidx.camera.core.resolutionselector.ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER,
                            ),
                        ).build(),
                )
                .build()
            analysis.setAnalyzer(executor) { proxy ->
                try {
                    // The Y (luminance) plane is all a barcode reader needs.
                    val plane = proxy.planes[0]
                    val buf = plane.buffer.also { it.rewind() }
                    val bytes = ByteArray(plane.rowStride * proxy.height)
                    buf.get(bytes, 0, minOf(buf.remaining(), bytes.size))
                    // Decoding runs on this background thread; results go to the main thread, where navigation
                    // and UI state live.
                    decoder.decode(bytes, proxy.width, proxy.height, plane.rowStride)?.let { code ->
                        mainExecutor.execute { onCode(code.text, code.format) }
                    }
                } finally {
                    proxy.close()
                }
            }
            runCatching {
                p.unbindAll()
                onCamera(p.bindToLifecycle(lifecycleOwner, CameraSelector.DEFAULT_BACK_CAMERA, preview, analysis))
            }
        }, ContextCompat.getMainExecutor(context))
        onDispose {
            provider?.unbindAll()
            executor.shutdown()
        }
    }
    AndroidView({ previewView }, Modifier.fillMaxSize())
}
