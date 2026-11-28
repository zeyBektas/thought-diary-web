"use client";

import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth/auth-provider";
import { getMemberOrganization, listMyOrganizationMemberships } from "@/lib/api/organizations";
import { ApiError } from "@/lib/api/client";
import { getAccessToken, readVerifiedIdentity } from "@/lib/auth/session";
import { eligibleOrganizationMemberships } from "@/lib/organizations/memberships";
import { readOrganizationPreference, writeOrganizationPreference } from "@/lib/organizations/preference";
import type { EligibleOrganizationMembership, ValidatedOrganizationContext } from "@/types/organizations";

type Scope = { userId: string; sessionGeneration: number; identityRevision: number; accessToken: string };
type Intent = "auto" | "personal" | "unselected" | { organizationId: string };
type Problem = "discovery" | "forbidden" | "unavailable" | "validation";
type Selection =
  | { phase: "inactive" | "discovering" | "validating" | "unselected" | "personal" }
  | { phase: "active"; context: ValidatedOrganizationContext }
  | { phase: "error"; problem: Problem };
type Choices = readonly EligibleOrganizationMembership[];

type Snapshot = { scope: Scope; choices: Choices; selection: Selection };
type Operation = {
  generation: number;
  signal: AbortSignal;
  current: () => boolean;
  publish: (choices: Choices, selection: Selection) => void;
};

interface OrganizationContextValue {
  choices: Choices;
  selection: Selection;
  selectOrganization: (id: string) => Promise<void>;
  refreshMemberships: () => Promise<void>;
  clearOrganization: () => void;
  isCurrentContext: (context: ValidatedOrganizationContext) => boolean;
}

const OrganizationContext = createContext<OrganizationContextValue | null>(null);
const emptyChoices: Choices = [];

function isVerified(scope: Scope) {
  const identity = readVerifiedIdentity();
  return identity.currentUser?.status === "ACTIVE" && identity.currentUser.userId === scope.userId &&
    identity.sessionGeneration === scope.sessionGeneration && identity.identityRevision === scope.identityRevision &&
    getAccessToken() === scope.accessToken;
}

function statusOf(error: unknown) {
  return error instanceof ApiError ? error.status : undefined;
}

export function OrganizationContextProvider({ children }: { children: ReactNode }) {
  const { currentUser, session, sessionGeneration, identityRevision } = useAuth();
  const userId = currentUser?.status === "ACTIVE" ? currentUser.userId : undefined;
  const accessToken = session?.accessToken;
  const scope = useMemo<Scope | null>(() => userId && accessToken
    ? { userId, sessionGeneration, identityRevision, accessToken }
    : null, [userId, sessionGeneration, identityRevision, accessToken]);
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const pending = useRef<{ scope: Scope; controller: AbortController } | null>(null);
  const generation = useRef(0);
  const intent = useRef<{ userId: string; sessionGeneration: number; value: Intent } | null>(null);

  const rememberIntent = useCallback((scope: Scope, value: Intent) => {
    intent.current = { userId: scope.userId, sessionGeneration: scope.sessionGeneration, value };
  }, []);

  const begin = useCallback((scope: Scope): Operation | null => {
    if (!isVerified(scope)) return null;
    pending.current?.controller.abort();
    const controller = new AbortController();
    const started = ++generation.current;
    pending.current = { scope, controller };
    const current = () => !controller.signal.aborted && started === generation.current && isVerified(scope);
    return {
      generation: started,
      signal: controller.signal,
      current,
      publish(choices, selection) {
        if (current()) setSnapshot({ scope, choices, selection });
      },
    };
  }, []);

  const rejectSelection = useCallback((scope: Scope, operation: Operation, choices: Choices, problem: Problem) => {
    rememberIntent(scope, "unselected");
    writeOrganizationPreference(scope.userId, null);
    operation.publish(choices, { phase: "error", problem });
  }, [rememberIntent]);

  const validate = useCallback(async (scope: Scope, operation: Operation, choices: Choices, id: string) => {
    if (!operation.current()) return;
    const membership = choices.find((choice) => choice.organizationId === id);
    if (!membership) {
      rejectSelection(scope, operation, choices, "unavailable");
      return;
    }

    rememberIntent(scope, { organizationId: id });
    operation.publish(choices, { phase: "validating" });
    try {
      const organization = await getMemberOrganization(id, operation.signal);
      if (!operation.current()) return;
      if (organization.id !== id || organization.status !== "ACTIVE") {
        rejectSelection(scope, operation, choices.filter((choice) => choice !== membership), "unavailable");
        return;
      }
      writeOrganizationPreference(scope.userId, id);
      operation.publish(choices, {
        phase: "active",
        context: { organization: { ...organization, status: "ACTIVE" }, membership, generation: operation.generation },
      });
    } catch (error) {
      if (!operation.current()) return;
      const status = statusOf(error);
      if (status === 403 || status === 404) {
        rejectSelection(scope, operation, choices.filter((choice) => choice !== membership), status === 403 ? "forbidden" : "unavailable");
      } else {
        operation.publish(choices, { phase: "error", problem: "validation" });
      }
    }
  }, [rejectSelection, rememberIntent]);

  const refreshMemberships = useCallback(async () => {
    if (!scope) return;
    const operation = begin(scope);
    if (!operation) return;
    operation.publish(emptyChoices, { phase: "discovering" });
    let choices: Choices;
    try {
      const episodes = await listMyOrganizationMemberships(operation.signal);
      if (!operation.current()) return;
      choices = eligibleOrganizationMemberships(episodes, scope.userId);
    } catch {
      operation.publish(emptyChoices, { phase: "error", problem: "discovery" });
      return;
    }

    const previous = intent.current;
    const sameSession = previous?.userId === scope.userId && previous.sessionGeneration === scope.sessionGeneration;
    const preference = sameSession ? null : readOrganizationPreference(scope.userId);
    const target = sameSession ? previous.value : preference !== null ? { organizationId: preference } : "auto";
    rememberIntent(scope, target);
    if (typeof target === "object") await validate(scope, operation, choices, target.organizationId);
    else if (target === "auto" && choices.length === 1) await validate(scope, operation, choices, choices[0].organizationId);
    else operation.publish(choices, { phase: target === "personal" ? "personal" : "unselected" });
  }, [scope, begin, validate, rememberIntent]);

  useLayoutEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      if (scope) void refreshMemberships();
      else {
        setSnapshot(null);
        intent.current = null;
      }
    });
    return () => {
      window.cancelAnimationFrame(frame);
      if (pending.current?.scope === scope) {
        pending.current.controller.abort();
        pending.current = null;
      }
    };
  }, [scope, refreshMemberships]);

  // Hide the old snapshot during render, before effect cleanup or new discovery.
  const view = snapshot?.scope === scope ? snapshot : null;
  const choices = view?.choices ?? emptyChoices;
  const selection: Selection = view?.selection ?? { phase: scope ? "discovering" : "inactive" };
  const isCurrentContext = useCallback((context: ValidatedOrganizationContext) =>
    scope !== null && generation.current === context.generation && isVerified(scope), [scope]);

  const selectOrganization = async (id: string) => {
    if (!scope) return;
    const operation = begin(scope);
    if (!operation) return;
    writeOrganizationPreference(scope.userId, null);
    await validate(scope, operation, choices, id);
  };

  const clearOrganization = () => {
    if (!scope) return;
    const operation = begin(scope);
    if (!operation) return;
    rememberIntent(scope, "personal");
    writeOrganizationPreference(scope.userId, null);
    operation.publish(choices, { phase: "personal" });
  };

  return <OrganizationContext.Provider value={{ choices, selection, selectOrganization, refreshMemberships, clearOrganization, isCurrentContext }}>
    {children}
  </OrganizationContext.Provider>;
}

export function useOrganizationContext() {
  return useContext(OrganizationContext);
}
