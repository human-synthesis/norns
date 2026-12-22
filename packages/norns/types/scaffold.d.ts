/** `title:string body:text?` → fields. */
export function parseFields(specs: any, taken?: any[]): any;
/**
 * @param {string} cwd
 * @param {string} kind feature, resource or route
 * @param {string[]} args name or path, then fields
 * @param {{ can?: string, signedIn?: boolean, public?: boolean, owner?: string, page?: boolean, dry?: boolean }} [opts]
 * @returns {{ files: string[], notes: string[] }}
 */
export function nornsNew(cwd: string, kind: string, [name, ...specs]?: string[], opts?: {
    can?: string;
    signedIn?: boolean;
    public?: boolean;
    owner?: string;
    page?: boolean;
    dry?: boolean;
}): {
    files: string[];
    notes: string[];
};
