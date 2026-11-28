import type { ShopContact } from "@/app/lib/shop-contact";

export default function LocalBusinessSchema({ contact }: { contact: ShopContact }) {
  const telephone = contact.tel.replace("tel:", "");
  const schema = {
    "@type": ["Optician", "LocalBusiness"],
    "@id": "https://www.darshanaoptical.com/#business",
    name: contact.name,
    alternateName: [
      "Darshana Opticals",
      "Darshana Optical Harur",
      "Darshana Opticals Harur",
      "Darshana Opticals Optical Store"
    ],
    image: "https://www.darshanaoptical.com/images/og-darshana-optical.jpg",
    logo: "https://www.darshanaoptical.com/logo.png",
    url: "https://www.darshanaoptical.com/",
    telephone,
    email: contact.email,
    priceRange: "₹₹",
    description:
      "Optical shop in Harur offering computerised eye tests, prescription glasses, spectacle frames, progressive lenses and sunglasses.",
    address: {
      "@type": "PostalAddress",
      streetAddress: contact.street,
      addressLocality: contact.city,
      addressRegion: contact.state,
      postalCode: contact.pincode,
      addressCountry: "IN",
    },
    geo: {
      "@type": "GeoCoordinates",
      latitude: 12.0559335,
      longitude: 78.477214,
    },
    openingHoursSpecification: [
      {
        "@type": "OpeningHoursSpecification",
        dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"],
        opens: "09:30",
        closes: "21:00",
      },
    ],
    hasMap: "https://maps.google.com/?cid=17446254256418647515",
    currenciesAccepted: "INR",
    paymentAccepted: "Cash, UPI, Card",
    availableLanguage: ["English", "Tamil"],
    contactPoint: {
      "@type": "ContactPoint",
      telephone,
      contactType: "customer service",
      availableLanguage: ["English", "Tamil"],
    },
    parentOrganization: { "@id": "https://www.darshanaoptical.com/#organization" },
    makesOffer: ["Computerised eye test", "Prescription glasses", "Spectacle frames", "Progressive lenses", "Sunglasses", "Contact lenses"].map((name) => ({
      "@type": "Offer",
      itemOffered: { "@type": "Service", name },
    })),
    areaServed: ["Harur", "Dharmapuri", "Tamil Nadu"],
    sameAs: [
      "https://www.instagram.com/darshanaoptical3108/",
      "https://maps.google.com/?cid=17446254256418647515",
    ],
  };

  const organization = {
    "@type": "Organization",
    "@id": "https://www.darshanaoptical.com/#organization",
    name: contact.name,
    url: "https://www.darshanaoptical.com/",
    logo: { "@type": "ImageObject", url: "https://www.darshanaoptical.com/logo.png", width: 512, height: 512 },
    email: contact.email,
    telephone,
    sameAs: schema.sameAs,
  };
  const website = {
    "@type": "WebSite",
    "@id": "https://www.darshanaoptical.com/#website",
    url: "https://www.darshanaoptical.com/",
    name: contact.name,
    alternateName: "Darshana Opticals Harur",
    inLanguage: "en-IN",
    publisher: { "@id": "https://www.darshanaoptical.com/#organization" },
  };
  const graph = { "@context": "https://schema.org", "@graph": [website, organization, schema] };

  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(graph) }}
    />
  );
}
