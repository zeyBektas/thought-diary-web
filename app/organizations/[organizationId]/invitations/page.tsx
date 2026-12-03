"use client";
import { useParams } from "next/navigation";
import { ProtectedRoute } from "@/components/auth/protected-route";
import { DiaryLayout } from "@/components/diary/diary-layout";
import { Invitations } from "@/components/organizations/invitations";
export default function Page() { const { organizationId } = useParams<{ organizationId: string }>(); return <ProtectedRoute><DiaryLayout><main className="mx-auto max-w-6xl px-4 py-8 sm:px-6"><Invitations id={organizationId} /></main></DiaryLayout></ProtectedRoute>; }
