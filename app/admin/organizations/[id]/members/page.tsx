"use client";

import { useParams } from "next/navigation";
import { OrganizationMembers } from "@/components/organizations/member-directory";

// The organization admin layout verifies the Platform Admin capability before mounting this page.
export default function AdminOrganizationMembersPage() {
  const { id } = useParams<{ id: string }>();
  return <OrganizationMembers id={id} platform />;
}
