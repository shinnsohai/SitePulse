import Image, { type StaticImageData } from "next/image";
import logo from "@/assets/clarity-logo.png";
import type { Phrase } from "@/lib/i18n/phrases";

// What clarity.com.sg says about the group. Change it here when the website changes.
const WEBSITE = "https://www.clarity.com.sg";
const TAGLINE = "Engineering, construction and industrial manpower";
const CERTIFICATES = ["ISO 9001 / 14001 / 45001", "bizSAFE STAR", "ASPRI", "SSIA"];
const NUMBERS = [
  ["3,000+", "People deployed"],
  ["5", "Companies in the group"],
  ["15+", "Years of combined experience"],
] as const;

type Props = {
  photo: StaticImageData;
  /** Which part of the photo to keep where it is cut off, such as "object-right". */
  photoPosition?: string;
  /** Puts the company's words in the worker's language. */
  t?: (phrase: Phrase) => string;
  children: React.ReactNode;
};

/** A sign-in page with the company beside the form on a computer, and as a short banner above it on a phone. */
export function SignInLayout({ photo, photoPosition, t = (phrase) => phrase, children }: Props) {
  return (
    <div className="flex flex-1 flex-col lg:flex-row">
      <section aria-label="Clarity Group" className="relative isolate flex flex-col justify-between overflow-hidden bg-brand-navy text-white lg:sticky lg:top-0 lg:h-dvh lg:min-h-[42rem] lg:w-[55%]">
        <Image
          src={photo}
          alt=""
          fill
          preload
          sizes="(min-width: 1024px) 55vw, 100vw"
          className={`-z-20 object-cover ${photoPosition ?? ""}`}
        />
        <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-brand-navy/95 via-brand-navy/70 to-brand-navy/60" />
        <div className="mx-auto flex w-full max-w-md items-center gap-4 px-5 pt-8 pb-5 lg:mx-0 lg:max-w-none lg:px-14 lg:pt-12">
          <span className="shrink-0 rounded-2xl bg-white p-2.5">
            <Image src={logo} alt="Clarity E&C Pte Ltd" loading="eager" className="h-auto w-20 lg:w-24" />
          </span>
          <p>
            <span className="block font-heading text-3xl font-semibold tracking-tight">Site Pulse</span>
            <span className="block text-base">by Clarity E&amp;C</span>
          </p>
        </div>
        <div className="hidden px-14 pb-12 lg:block">
          <p className="flex items-center gap-3 text-base font-semibold">
            <span aria-hidden className="size-2 shrink-0 rounded-full bg-brand-orange" /> {t(TAGLINE)}
          </p>
          <p className="mt-4 font-heading text-6xl leading-none font-black tracking-tight uppercase xl:text-7xl">
            Clarity<br />Group<span aria-hidden className="ml-2 inline-block size-[0.22em] bg-brand-orange" />
          </p>
          <dl className="mt-10 grid grid-cols-3 gap-6 border-t border-white/30 pt-6">
            {NUMBERS.map(([number, label]) => (
              <div key={label} className="flex min-w-0 flex-col-reverse justify-end gap-1 wrap-anywhere">
                <dt className="text-sm">{t(label)}</dt>
                <dd className="font-heading text-3xl font-bold">{number}</dd>
              </div>
            ))}
          </dl>
          <Certificates t={t} className="mt-8" />
        </div>
        <div aria-hidden className="h-1 bg-brand-orange lg:hidden" />
      </section>
      <div className="flex flex-1 flex-col">
        {children}
        <footer className="bg-brand-navy px-5 py-6 text-white lg:hidden">
          <div className="mx-auto max-w-md">
            <p className="font-heading text-xl font-black uppercase">
              Clarity Group<span aria-hidden className="ml-1 inline-block size-2 bg-brand-orange" />
            </p>
            <p className="mt-1 text-base">{t(TAGLINE)}</p>
            <Certificates t={t} className="mt-4" />
          </div>
        </footer>
      </div>
    </div>
  );
}

function Certificates({ t, className }: { t: (phrase: Phrase) => string; className: string }) {
  return (
    <div className={className}>
      <p className="sr-only">{t("Certified and audited")}</p>
      <ul className="flex flex-wrap gap-2">
        {CERTIFICATES.map((name) => (
          <li key={name} className="rounded-full border border-white/50 px-3 py-1 text-sm font-medium">{name}</li>
        ))}
      </ul>
      <a href={WEBSITE} target="_blank" rel="noopener" className="mt-3 inline-flex min-h-12 items-center text-base font-semibold underline decoration-brand-orange decoration-2 underline-offset-4">
        clarity.com.sg
      </a>
    </div>
  );
}
