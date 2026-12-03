"use client";
import { useParams } from "next/navigation";
import { Invitations } from "@/components/organizations/invitations";
export default function Page() { const { id } = useParams<{ id: string }>(); return <Invitations id={id} platform />; }
