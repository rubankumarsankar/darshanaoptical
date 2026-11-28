import type { Metadata } from "next";
import { Manrope } from "next/font/google";
import "./globals.css";
import SmoothScroll from "./components/motion/SmoothScroll";
import PageLoadProgress from "./components/motion/PageLoadProgress";
import { BookingProvider } from "./components/booking/BookingContext";
import BookingModal from "./components/booking/BookingModal";
import { GoogleAnalytics } from "@next/third-parties/google";
import { getShopContact } from "./lib/shop-contact.server";
import { ShopContactProvider } from "./components/site/ShopContact";
import RevealOnScroll from "./components/motion/RevealOnScroll";
import LocalBusinessSchema from "./components/seo/LocalBusinessSchema";
import MobileActionDock from "./components/layout/MobileActionDock";

const manrope = Manrope({
  variable: "--font-manrope",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  display: "swap",
  preload: true,
});

const BASE_URL = "https://www.darshanaoptical.com";

export const metadata: Metadata = {
  metadataBase: new URL(BASE_URL),
  title: {
    default: "Darshana Optical (Darshana Opticals) | Optical Shop in Harur",
    template: "%s | Darshana Optical",
  },
  description:
    "Darshana Optical (Darshana Opticals), Harur — eye tests, prescription glasses, frames, progressive lenses and sunglasses on Salem Bypass Road. Call +91 88705 71536.",
  keywords: [
    "Darshana Optical",
    "Darshana Opticals",
    "Darshana Optical Harur",
    "Darshana Opticals Harur",
    "Darshana Opticals Harur Tamil Nadu",
    "Darshana Opticals eye testing",
    "Darshana Opticals spectacle frames",
    "optical shop Harur",
    "opticals in Harur",
    "eyewear Harur",
    "eye testing Harur",
    "spectacles Harur",
    "frames Harur Tamil Nadu",
    "lenses Harur",
    "progressive lenses Harur",
    "optician Harur",
    "best optical shop Dharmapuri",
    "eye care Tamil Nadu",
    "prescription glasses Harur",
  ],
  authors: [{ name: "Darshana Optical", url: BASE_URL }],
  creator: "Darshana Optical",
  publisher: "Darshana Optical",
  alternates: {
    canonical: "/",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: { index: true, follow: true, "max-image-preview": "large" },
  },
  openGraph: {
    title: "Darshana Optical (Darshana Opticals) | Optical Shop in Harur",
    description:
      "Visit Darshana Optical in Harur for eye tests, prescription glasses, frames, progressive lenses and sunglasses.",
    url: BASE_URL,
    siteName: "Darshana Optical",
    images: [
      {
        url: "/images/og-darshana-optical.jpg",
        width: 1200,
        height: 630,
        alt: "Darshana Optical Store in Harur",
      },
    ],
    type: "website",
    locale: "en_IN",
  },
  twitter: {
    card: "summary_large_image",
    title: "Darshana Optical (Darshana Opticals) | Optical Shop in Harur",
    description:
      "Visit Darshana Optical in Harur for eye tests, prescription glasses, frames, progressive lenses and sunglasses.",
    images: ["/images/og-darshana-optical.jpg"],
  },
  // Search-engine ownership codes. Paste each code into the matching
  // Vercel environment variable and redeploy; empty ones are left out.
  verification: {
    google: process.env.GOOGLE_SITE_VERIFICATION || undefined,
    other: {
      ...(process.env.BING_SITE_VERIFICATION ? { "msvalidate.01": process.env.BING_SITE_VERIFICATION } : {}),
      ...(process.env.FACEBOOK_DOMAIN_VERIFICATION ? { "facebook-domain-verification": process.env.FACEBOOK_DOMAIN_VERIFICATION } : {}),
    },
  },
  // Business and map details for Facebook, Instagram, WhatsApp and Bing link previews.
  other: {
    "geo.region": "IN-TN",
    "geo.placename": "Harur, Dharmapuri, Tamil Nadu",
    "geo.position": "12.0559335;78.477214",
    ICBM: "12.0559335, 78.477214",
    "place:location:latitude": "12.0559335",
    "place:location:longitude": "78.477214",
    "business:contact_data:street_address": "Salem Bypass Road, opposite Vasanth & Co",
    "business:contact_data:locality": "Harur",
    "business:contact_data:region": "Tamil Nadu",
    "business:contact_data:postal_code": "636903",
    "business:contact_data:country_name": "India",
    "business:contact_data:phone_number": "+91 88705 71536",
    "business:contact_data:website": BASE_URL,
  },
  icons: {
    icon: "/favicon.ico",
    shortcut: "/favicon.ico",
    apple: "/favicon.ico",
  },
};

export default async function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Built into the page; the provider refreshes it from Settings in the browser.
  const contact = await getShopContact();
  return (
    <html
      lang="en"
      className={`${manrope.variable} h-full antialiased scroll-smooth`}
      data-scroll-behavior="smooth"
      // data-reveal is set by the inline script before React loads.
      suppressHydrationWarning
    >
      <head>
        {/* Turn on scroll reveals before first paint (not for reduced motion); RevealOnScroll does the rest. */}
        <script
          dangerouslySetInnerHTML={{
            __html: "if('IntersectionObserver' in window&&!matchMedia('(prefers-reduced-motion: reduce)').matches)document.documentElement.dataset.reveal='on'",
          }}
        />
        <LocalBusinessSchema contact={contact} />
      </head>
      <body className="min-h-full flex flex-col">
        <PageLoadProgress />
        <SmoothScroll />
        <RevealOnScroll />
        <ShopContactProvider initial={contact}>
        <BookingProvider>
          {children}
          <BookingModal />
          <MobileActionDock />
        </BookingProvider>
        </ShopContactProvider>
      </body>
      <GoogleAnalytics gaId="G-10ZFZ1TVTY" />
    </html>
  );
}
