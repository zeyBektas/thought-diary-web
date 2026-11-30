"use client";

import { useParams } from "next/navigation";
import { MembershipHistory } from "@/components/organizations/membership-history";

export default function MembershipHistoryPage() {
  const { id, membershipId } = useParams<{ id: string; membershipId: string }>();
  return <MembershipHistory organizationId={id} membershipId={membershipId} />;
}
