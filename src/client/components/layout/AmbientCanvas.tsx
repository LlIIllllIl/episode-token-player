import { useEffect, useRef } from "preact/hooks";
import { mountSceneEffects } from "../../features/sceneEffects";
import { chatOpen } from "../../stores/chat";
import { playbackPhase, registeredMediaPlayer } from "../../stores/player";

export function AmbientCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const shell = canvas?.closest<HTMLElement>(".shell");
    if (!canvas || !shell) return;
    return mountSceneEffects(canvas, shell, { chatOpen, playbackPhase, mediaPlayer: registeredMediaPlayer });
  }, []);
  return <canvas ref={canvasRef} id="ambientCanvas" class="ambient-canvas" aria-hidden="true" />;
}
