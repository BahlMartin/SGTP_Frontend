import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  AlertCircle,
  RefreshCw,
  Upload,
  ArrowLeft,
} from 'lucide-react';
import { captureVideoFrameToFile } from './recipeImageTransform';

export default function RecipeWebcamCapture({
  stream,
  cameraStatus,
  cameraError,
  videoDevices = [],
  selectedDeviceId = '',
  onSwitchCamera,
  onRetryCamera,
  onCapture,
  onFallbackToFile,
}) {
  const videoRef = useRef(null);
  const [readyStream, setReadyStream] = useState(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [captureErrorState, setCaptureErrorState] = useState({
    stream: null,
    message: '',
  });

  const isVideoReady = Boolean(
    stream && cameraStatus === 'active' && readyStream === stream
  );
  const captureError =
    captureErrorState.stream === stream ? captureErrorState.message : '';

  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return undefined;

    if (stream) {
      videoEl.srcObject = stream;
      if (typeof videoEl.play === 'function') {
        videoEl.play().catch(() => {});
      }
    } else {
      videoEl.srcObject = null;
    }

    return () => {
      videoEl.srcObject = null;
    };
  }, [stream, cameraStatus]);

  const handleVideoReady = () => {
    const videoEl = videoRef.current;
    if (videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0 && stream) {
      setReadyStream(stream);
    }
  };

  const handleCaptureClick = async () => {
    if (
      cameraStatus !== 'active' ||
      !isVideoReady ||
      isCapturing ||
      !videoRef.current
    ) {
      return;
    }

    setIsCapturing(true);
    setCaptureErrorState({ stream, message: '' });
    try {
      const result = await captureVideoFrameToFile(videoRef.current);
      onCapture?.(result.file);
    } catch (err) {
      setCaptureErrorState({
        stream,
        message:
          err?.message ||
          'No se pudo capturar la foto desde la cámara. Intente nuevamente.',
      });
    } finally {
      setIsCapturing(false);
    }
  };

  return (
    <div className="ocr-webcam">
      <div className="ocr-webcam__toolbar">
        <div className="ocr-webcam__title">
          <span
            className={`ocr-webcam__status-dot ${
              isVideoReady ? 'ocr-webcam__status-dot--active' : ''
            }`}
            aria-hidden="true"
          />
          <span>Cámara en vivo</span>
        </div>

        <div className="ocr-webcam__toolbar-actions">
          {videoDevices.length > 1 && (
            <select
              className="ocr-webcam__select"
              aria-label="Seleccionar cámara"
              value={selectedDeviceId}
              onChange={(e) => onSwitchCamera?.(e.target.value)}
              disabled={cameraStatus === 'starting' || isCapturing}
            >
              {videoDevices.map((device, index) => (
                <option key={device.deviceId || index} value={device.deviceId}>
                  {device.label || `Cámara ${index + 1}`}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            className="ocr-webcam__back-btn"
            onClick={onFallbackToFile}
            disabled={isCapturing}
          >
            <ArrowLeft size={15} />
            Volver a archivo
          </button>
        </div>
      </div>

      <div className="ocr-webcam__stage">
        {cameraStatus === 'error' ? (
          <div className="ocr-webcam__error" role="alert">
            <AlertCircle size={32} className="ocr-webcam__error-icon" />
            <p className="ocr-webcam__error-message">
              {cameraError?.message || 'No se pudo iniciar la cámara.'}
            </p>
            <div className="ocr-webcam__error-actions">
              <button
                type="button"
                className="ocr-webcam__retry-btn"
                onClick={onRetryCamera}
              >
                <RefreshCw size={15} />
                Reintentar cámara
              </button>
              <button
                type="button"
                className="ocr-webcam__fallback-btn"
                onClick={onFallbackToFile}
              >
                <Upload size={15} />
                Seleccionar archivo
              </button>
            </div>
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              className="ocr-webcam__video"
              autoPlay
              playsInline
              muted
              onLoadedMetadata={handleVideoReady}
              onCanPlay={handleVideoReady}
            />

            <div className="ocr-webcam__guide" aria-hidden="true">
              <span className="ocr-webcam__guide-corner ocr-webcam__guide-corner--tl" />
              <span className="ocr-webcam__guide-corner ocr-webcam__guide-corner--tr" />
              <span className="ocr-webcam__guide-corner ocr-webcam__guide-corner--bl" />
              <span className="ocr-webcam__guide-corner ocr-webcam__guide-corner--br" />
              <span className="ocr-webcam__hint">
                Encuadre la receta completa con buena iluminación
              </span>
            </div>

            {(cameraStatus === 'starting' || !isVideoReady) && (
              <div className="ocr-webcam__loading" role="status">
                <span
                  className="ocr-modal__spinner ocr-webcam__spinner"
                  aria-hidden="true"
                />
                <span>Iniciando cámara...</span>
              </div>
            )}
          </>
        )}
      </div>

      {captureError && (
        <div
          className="ocr-modal__error-alert ocr-webcam__capture-error"
          role="alert"
        >
          <AlertCircle size={18} />
          <span>{captureError}</span>
        </div>
      )}

      <div className="ocr-webcam__controls">
        <button
          type="button"
          className="ocr-webcam__capture-btn"
          onClick={handleCaptureClick}
          disabled={!isVideoReady || isCapturing}
        >
          {isCapturing ? (
            <>
              <span className="ocr-modal__spinner" aria-hidden="true" />
              Capturando...
            </>
          ) : (
            <>
              <Camera size={18} />
              Capturar foto
            </>
          )}
        </button>
      </div>
    </div>
  );
}
