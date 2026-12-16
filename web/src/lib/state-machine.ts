"use client";

import { useCallback, useReducer } from "react";

export type TransitionTarget<S extends string, C, E extends { type: string }> =
  | S
  | {
      target: S;
      guard?: (context: C, event: E) => boolean;
      assign?: (context: C, event: E) => C;
    };

export type StateNodeConfig<S extends string, C, E extends { type: string }> = {
  on?: Partial<{
    [K in E["type"]]: TransitionTarget<S, C, Extract<E, { type: K }>>;
  }>;
};

export type MachineConfig<S extends string, C, E extends { type: string }> = {
  id: string;
  initial: S;
  context: C;
  states: Record<S, StateNodeConfig<S, C, E>>;
};

export type MachineSnapshot<S extends string, C> = {
  value: S;
  context: C;
};

export function transitionMachine<S extends string, C, E extends { type: string }>(
  config: MachineConfig<S, C, E>,
  snapshot: MachineSnapshot<S, C>,
  event: E,
): MachineSnapshot<S, C> {
  const stateNode = config.states[snapshot.value];
  const rawRule = stateNode?.on?.[event.type as E["type"]];
  if (!rawRule) return snapshot;

  if (typeof rawRule === "string") {
    const target = rawRule as S;
    return target === snapshot.value ? snapshot : { value: target, context: snapshot.context };
  }

  const rule = rawRule as {
    target: S;
    guard?: (context: C, event: E) => boolean;
    assign?: (context: C, event: E) => C;
  };
  if (rule.guard && !rule.guard(snapshot.context, event)) return snapshot;
  const nextContext = rule.assign ? rule.assign(snapshot.context, event) : snapshot.context;
  if (rule.target === snapshot.value && nextContext === snapshot.context) return snapshot;
  return { value: rule.target, context: nextContext };
}

export function useStateMachine<S extends string, C, E extends { type: string }>(
  config: MachineConfig<S, C, E>,
) {
  const reducer = useCallback(
    (snapshot: MachineSnapshot<S, C>, event: E) => transitionMachine(config, snapshot, event),
    [config],
  );
  const [state, send] = useReducer(reducer, { value: config.initial, context: config.context });
  return [state, send] as const;
}
