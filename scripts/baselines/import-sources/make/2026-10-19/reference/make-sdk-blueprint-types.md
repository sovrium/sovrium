# Make blueprint TypeScript types (official SDK)

Transcribed verbatim from `src/endpoints/blueprints.ts` of github.com/integromat/make-typescript-sdk
(MIT, Make's own GitHub organisation) at commit `b09a3791aa4f045a1bdc140c089ae458b4d01813`, lines 5-91.

```ts
/**
 * Represents a node in a Make scenario blueprint.
 * Each node is a module in the scenario with its configuration.
 */
export type BlueprintNode = {
    /** Unique identifier of the node within the blueprint */
    id: number;
    /** The module type (e.g., 'http:ActionSendData') */
    module: string;
    /** Version of the module */
    version: number;
    /** Module mappable parameters */
    mapper?: Record<string, JSONValue>;
    /** Module metadata */
    metadata?: Record<string, JSONValue>;
    /** Module parameters */
    parameters?: Record<string, JSONValue>;
    /** Routes to other nodes (only for router nodes) */
    routes?: Array<BlueprintRoute>;
    /** Error handling nodes */
    onerror?: BlueprintNode[];
    /** Whether this node is a (web|mail)hook-based trigger */
    listener?: boolean;
    /** Filter conditions for the node */
    filter?: {
        /** Name of the filter */
        name: string;
        /** Conditions for the filter */
        conditions?: {
            /** Left operand */
            a?: string;
            /** Operator */
            o: string;
            /** Right operand */
            b?: string;
        }[][];
    };
};

/**
 * Represents a route of a router node in a blueprint.
 * Routes define the flow of execution of modules.
 */
export type BlueprintRoute = {
    /** Nodes in the route */
    flow: BlueprintNode[];
};

/**
 * Represents a complete scenario blueprint.
 * Blueprints define the structure and behavior of scenarios.
 */
export type Blueprint = {
    /** Name of the blueprint */
    name: string;
    /** The main flow of nodes in the blueprint */
    flow: BlueprintNode[];
    /** Metadata for the blueprint */
    metadata: Record<string, JSONValue>;
    /** Scheduling configuration for the blueprint */
    scheduling: Scheduling;
    /** Interface configuration for the blueprint */
    interface: ScenarioInterface;
    /** @deprecated */
    io?: {
        input_spec: DataStructureField[];
        output_spec: DataStructureField[];
    };
};

/**
 * Response format for getting a scenario blueprint.
 */
type GetScenarioBlueprintResponse = {
    /** Response code */
    code: string;
    /** Response data */
    response: {
        /** The scenario blueprint */
        blueprint: Blueprint;
        metadata?: {
            input_spec: DataStructureField[];
            output_spec: DataStructureField[];
        };
        scheduling: Scheduling;
    };
};
```
