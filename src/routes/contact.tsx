import { createFileRoute, Link } from "@tanstack/react-router";
import { MapPin } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageHero } from "@/components/site/PageHero";
import { hospitalInfo } from "@/lib/hospital-data";

export const Route = createFileRoute("/contact")({
  head: () => ({ meta: [
    { title: "Contact Gura Hospital" },
    { name: "description", content: "Contact and location information for Gura Hospital in Kenya." },
    { property: "og:title", content: "Contact Us | Gura Hospital" },
    { property: "og:description", content: "Location and contact information for Gura Hospital." },
  ] }),
  component: Contact,
});

function Contact() {
  return <>
    <PageHero title="Contact Us" subtitle="Gura Hospital is preparing its Kenyan patient services. Contact details will be published when confirmed." mediaLabel="Hospital entrance photograph placeholder" />
    <section className="mx-auto max-w-7xl px-4 py-16 md:py-20">
      <div className="max-w-2xl rounded-2xl border border-border bg-card p-8">
        <MapPin className="size-6 text-accent" />
        <h2 className="mt-4 text-2xl">Gura Hospital, Kenya</h2>
        <p className="mt-2 text-muted-foreground">{hospitalInfo.address}</p>
        <p className="mt-2 text-sm text-muted-foreground">{hospitalInfo.hours}</p>
        <p className="mt-5 text-sm text-muted-foreground">Phone, email, facility address, and service hours are to be confirmed.</p>
        <div className="mt-8 flex flex-wrap gap-3">
          <Button asChild size="pill" variant="gold"><Link to="/book-appointment">Request an appointment</Link></Button>
          <Button asChild size="pill" variant="outlineNavy"><Link to="/find-a-doctor">Find a doctor</Link></Button>
        </div>
      </div>
    </section>
  </>;
}
