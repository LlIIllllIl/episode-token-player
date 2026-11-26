import { getSanctuaryGreeting } from "../../features/companion";
import { MascotButton } from "./MascotButton";

const LIGHT_BULBS = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] as const;

export interface HeroStageProps {
  title?: string;
}

export function HeroStage({ title = "SANCTUARY" }: HeroStageProps = {}) {
  return (
    <header class="hero">
      <div class="hero-stage">
        <div class="stage-light-row" aria-hidden="true">
          {LIGHT_BULBS.map((index) => (
            <i key={index} />
          ))}
        </div>

        <MascotButton
          mascot="sulong"
          figureClass="hero-mascot hero-mascot-sulong"
          sizes="(max-width: 639px) 72px, 212px"
        />

        <div class="hero-copy">
          <span class="hero-kicker">發發的放映室</span>
          <h1>{title}</h1>
          <p class="hero-greeting">{getSanctuaryGreeting()}</p>
        </div>

        <MascotButton
          mascot="pangbao"
          figureClass="hero-mascot hero-mascot-pangbao"
          sizes="(max-width: 639px) 78px, 226px"
        />

        <div class="stage-light-row stage-light-row-bottom" aria-hidden="true">
          {LIGHT_BULBS.map((index) => (
            <i key={index} />
          ))}
        </div>
      </div>
    </header>
  );
}
