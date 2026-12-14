import { ApplicationDetail } from "./ApplicationDetail";

export default async function ApplicationPage({ params, searchParams }: {
  params: Promise<{ publicId: string }>;
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const [{ publicId }, { returnTo }] = await Promise.all([params, searchParams]);
  return <ApplicationDetail publicId={publicId} returnTo={typeof returnTo === "string" ? returnTo : undefined} />;
}
