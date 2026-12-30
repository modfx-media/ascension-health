import { withCmsPageSchema } from "@/components/cms/CmsSchemaOverlay";
import type { Metadata } from "next";
import { withCmsMetadata } from "@/lib/cms/metadata";
import { ConditionStub } from "@/components/ConditionStub";

export async function generateMetadata(): Promise<Metadata> {
  return withCmsMetadata("/conditions-treated/scoliosis/", {
  title: "Scoliosis in Fernley, NV",
  description:
    "Scoliosis care in Fernley, NV. Ascension Health offers non-surgical chiropractic care for scoliosis and related postural conditions.",
  alternates: { canonical: "/conditions-treated/scoliosis/" },
});
}

export const revalidate = 3600;

function Page() {
  return (
    <ConditionStub
      title="Scoliosis"
      slug="scoliosis"
      intro="Many cases of scoliosis do not require surgery or extensive treatment, but if the curvature becomes more severe, medical intervention may be needed. Scoliosis appears equally in boys and girls, but typically girls are more likely to develop significant curvature that warrants treatment."
    />
  );
}

export default withCmsPageSchema("/conditions-treated/scoliosis/", Page);
