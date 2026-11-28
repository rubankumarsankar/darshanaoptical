const BASE_URL = "https://www.darshanaoptical.com";

/** BreadcrumbList JSON-LD: Home › {name}. Helps Google show clean sitelinks. */
export default function BreadcrumbSchema({ name, path }: { name: string; path: string }) {
  const schema = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${BASE_URL}/` },
      { "@type": "ListItem", position: 2, name, item: `${BASE_URL}${path}` },
    ],
  };
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />;
}
