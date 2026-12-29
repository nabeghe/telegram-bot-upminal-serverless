function col(name) {
  const obj = {
    name,
    primaryKey: () => obj,
    unique: () => obj,
    notNull: () => obj,
    default: () => obj,
    deprecated: () => obj,
  };
  return obj;
}

export const table = (name, columns) => ({ __table: name, ...columns });
export const integer = (name) => col(name);
export const text = (name) => col(name);
export const boolean = (name) => col(name);
export const json = (name) => col(name);
export const real = (name) => col(name);
export const blob = (name) => col(name);

export const index = (name) => ({ on: () => ({ name }) });
export const uniqueIndex = (name) => ({ on: () => ({ name }) });
export const check = (name) => ({ name });

export const eq = (a, b) => ({ op: 'eq', a, b });
export const ne = (a, b) => ({ op: 'ne', a, b });
export const and = (...args) => ({ op: 'and', args });
export const or = (...args) => ({ op: 'or', args });
export const lte = (a, b) => ({ op: 'lte', a, b });
export const gte = (a, b) => ({ op: 'gte', a, b });
export const gt = (a, b) => ({ op: 'gt', a, b });
export const inArray = (a, b) => ({ op: 'inArray', a, b });
export const notInArray = (a, b) => ({ op: 'notInArray', a, b });
export const asc = (a) => ({ op: 'asc', a });
export const desc = (a) => ({ op: 'desc', a });
export const sql = (strings, ...values) => ({ strings, values });
