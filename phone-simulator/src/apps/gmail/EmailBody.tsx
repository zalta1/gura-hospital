import DOMPurify from "dompurify";
import { usePhone } from "@/core/store";
import type { EmailBody } from "@/core/types";

/** Renders an email body: branded Gura template, or sanitised provider HTML. */
export function EmailBodyView({ body }: { body: EmailBody }) {
  const { openUrl } = usePhone();

  if (body.kind === "html") {
    return (
      <div
        className="prose max-w-none text-[14px]"
        onClick={(event) => {
          const anchor = (event.target as HTMLElement).closest("a");
          if (anchor?.href) {
            event.preventDefault();
            openUrl(anchor.href);
          }
        }}
        dangerouslySetInnerHTML={{ __html: DOMPurify.sanitize(body.html, { USE_PROFILES: { html: true } }) }}
      />
    );
  }

  return (
    <div className="overflow-hidden rounded-xl border border-black/10 bg-white text-[#202124]">
      <div className="flex items-center gap-3 bg-gura px-5 py-4">
        <img src="/gura-logo.png" alt="" className="h-10 w-10 rounded-lg bg-white object-contain" />
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-gold">Gura Hospital</p>
          <p className="text-[13px] text-white/80">Care, without the queues</p>
        </div>
      </div>
      <div className="space-y-3 px-5 py-5 text-[14px] leading-relaxed">
        <h2 className="text-[20px] font-semibold text-gura">{body.heading}</h2>
        {body.intro ? <p>{body.intro}</p> : null}
        {body.paragraphs.map((paragraph, index) => <p key={index}>{paragraph}</p>)}
        {body.highlight?.length ? (
          <table className="w-full overflow-hidden rounded-lg border border-black/10 text-[13px]">
            <tbody>
              {body.highlight.map((row) => (
                <tr key={row.label} className="border-b border-black/5 last:border-0">
                  <td className="bg-[#f6f8f7] px-3 py-2 text-[#5f6368]">{row.label}</td>
                  <td className="px-3 py-2 font-semibold">{row.value}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}
        {body.button ? (
          <div className="pt-1 text-center">
            <button type="button" onClick={() => openUrl(body.button!.url)} className="rounded-full bg-gold px-6 py-2.5 text-[14px] font-semibold text-white shadow">
              {body.button.label}
            </button>
          </div>
        ) : null}
        {body.footnote ? <p className="text-[12px] text-[#5f6368]">{body.footnote}</p> : null}
      </div>
      <div className="bg-[#f6f8f7] px-5 py-4 text-center text-[11px] text-[#5f6368]">
        Gura Hospital · Nairobi, Kenya
        <br />
        No cash payments · M-Pesa and patient portal only
        <br />
        <span className="underline">Manage notifications</span> · <span className="underline">Privacy</span>
      </div>
    </div>
  );
}
