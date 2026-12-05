import { useEffect } from "preact/hooks";
import { Sparkles, Stamp, Ticket } from "lucide-preact";
import { ERAS, ERA_ORDER } from "../../config/eras";
import { CONCERT_TICKET_ZONES } from "../../config/fanContent";
import { enabledIdols, findIdol, primaryIdol } from "../../stores/idols";
import { nickname } from "../../stores/era";
import {
  buildForgeTicket,
  defaultForgeTaglineForIdols,
  forgeGenerating,
  forgeIdolIds,
  forgeKeep,
  forgeNickname,
  forgeSeat,
  forgeSerial,
  forgeStyle,
  forgeTagline,
  generateConcertPoster,
  setForgeNickname,
  setForgeSeat,
  setForgeStyle,
  setForgeTagline,
  toggleForgeIdol,
} from "../../stores/concert";
import { ImageWithFallback } from "../primitives/ImageWithFallback";
import { FoilCard } from "../primitives/FoilCard";
import { Button } from "../primitives/Button";

export function ConcertTicketForge() {
  const selectedIds = forgeIdolIds.value;
  const idols = enabledIdols.value;
  const selected = selectedIds
    .map((id) => findIdol(id))
    .filter((idol): idol is NonNullable<ReturnType<typeof findIdol>> => Boolean(idol));
  const ticketIdols = selected.length > 0 ? selected : [primaryIdol.value];
  const era = ERAS[forgeStyle.value];
  const serial = forgeSerial.value;
  const ticket = buildForgeTicket();
  const defaultTagline = defaultForgeTaglineForIdols(ticketIdols);

  useEffect(() => {
    if (!forgeNickname.value) {
      setForgeNickname(nickname.value);
    }
  }, []);

  return (
    <section class="concert-module forge-module" aria-labelledby="forge-title">
      <div class="section-head">
        <h2 id="forge-title">3D 烫金电子票</h2>
      </div>

      <FoilCard class="forge-ticket" label="可倾斜查看反光的演唱会电子票预览">
        <div
          class={`forge-ticket-face is-${forgeStyle.value}`}
          style={{ "--forge-accent": era.swatch } as Record<string, string>}
        >
          <span class="forge-ticket-notch is-top" aria-hidden="true" />
          <span class="forge-ticket-notch is-bottom" aria-hidden="true" />
          <header class="forge-ticket-head">
            <span class="forge-ticket-brand">
              <Ticket size={15} strokeWidth={1.5} aria-hidden="true" />
              <span>SANCTUARY · {era.name}</span>
            </span>
            <span class="forge-ticket-serial numeric">{serial}</span>
          </header>

          <div class="forge-ticket-main">
            <h3>{ticketIdols.map((idol) => idol.name).join(" × ")}</h3>
            <p class="forge-ticket-tagline">{ticket.episodeTitle}</p>

            <div class="forge-ticket-seals">
              {ticketIdols.map((idol) => (
                <span key={idol.id} class="forge-ticket-seal" aria-label={`${idol.name} 印章`}>
                  <ImageWithFallback src={idol.mascotAvatarUrl} alt="" fallbackLabel={idol.name} width={52} height={52} />
                  <small>{idol.theme.badgeText}</small>
                </span>
              ))}
            </div>

            <dl class="forge-ticket-meta">
              <div>
                <dt>持票人</dt>
                <dd>{forgeNickname.value || nickname.value}</dd>
              </div>
              <div>
                <dt>座区</dt>
                <dd>{forgeSeat.value}</dd>
              </div>
            </dl>
          </div>

          <footer class="forge-ticket-foot">
            <span class="forge-ticket-barcode" aria-hidden="true">
              {Array.from(serial).map((char, index) => (
                <i key={`${char}-${index}`} style={{ width: `${1 + (char.charCodeAt(0) % 3)}px` }} />
              ))}
            </span>
            <span class="forge-ticket-date numeric">0917 × 0327</span>
            <span class="forge-ticket-stamp" aria-hidden="true">
              <Stamp size={15} strokeWidth={1.5} />
            </span>
          </footer>
        </div>
      </FoilCard>

      <div class="forge-controls">
        <div class="forge-control-group">
          <span class="field-label">主题</span>
          <div class="forge-era-rail" role="group" aria-label="票面主题">
            {ERA_ORDER.map((eraId) => (
              <button
                key={eraId}
                type="button"
                class={`forge-era-chip${forgeStyle.value === eraId ? " is-active" : ""}`}
                style={{ "--era-swatch": ERAS[eraId].swatch } as Record<string, string>}
                aria-pressed={forgeStyle.value === eraId ? "true" : "false"}
                onClick={() => setForgeStyle(eraId)}
              >
                <span aria-hidden="true" />
                {ERAS[eraId].name}
              </button>
            ))}
          </div>
        </div>

        <div class="forge-control-group">
          <span class="field-label">偶像</span>
          <div class="forge-idol-rail" role="group" aria-label="选择票面偶像">
            {idols.map((idol) => {
              const active = selectedIds.includes(idol.id);
              return (
                <button
                  key={idol.id}
                  type="button"
                  class={`forge-idol-chip${active ? " is-active" : ""}`}
                  aria-pressed={active ? "true" : "false"}
                  onClick={() => toggleForgeIdol(idol.id)}
                >
                  <ImageWithFallback src={idol.mascotAvatarUrl} alt="" fallbackLabel={idol.name} width={22} height={22} />
                  {idol.name}
                </button>
              );
            })}
          </div>
        </div>

        <div class="feed-form-row">
          <label class="field">
            <span class="field-label">持票人</span>
            <input
              class="input"
              value={forgeNickname.value}
              maxLength={16}
              onInput={(event) => setForgeNickname((event.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <label class="field">
            <span class="field-label">座区</span>
            <select
              class="select"
              value={forgeSeat.value}
              onChange={(event) => setForgeSeat((event.currentTarget as HTMLSelectElement).value)}
            >
              {CONCERT_TICKET_ZONES.map((zone) => (
                <option key={zone} value={zone}>{zone}</option>
              ))}
            </select>
          </label>
        </div>

        <label class="field">
          <span class="forge-field-head">
            <span class="field-label">巡演主题</span>
            <small class="numeric" aria-hidden="true">{forgeTagline.value.length}/24</small>
          </span>
          <input
            class="input"
            value={forgeTagline.value}
            maxLength={24}
            placeholder={defaultTagline}
            onInput={(event) => setForgeTagline((event.currentTarget as HTMLInputElement).value)}
          />
        </label>

        <label class="forge-checkbox">
          <input
            type="checkbox"
            checked={forgeKeep.value}
            onChange={(event) => { forgeKeep.value = (event.currentTarget as HTMLInputElement).checked; }}
          />
          <span>同步存入手账</span>
        </label>

        <Button
          variant="foil"
          block
          loading={forgeGenerating.value}
          onClick={() => void generateConcertPoster()}
        >
          <Sparkles size={16} strokeWidth={1.5} aria-hidden="true" />
          导出烫金电子票
        </Button>
      </div>
    </section>
  );
}
