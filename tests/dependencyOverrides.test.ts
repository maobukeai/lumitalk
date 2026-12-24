import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

/**
 * package.json 的 overrides 把 css-select 内部的 domutils 强制升到 4.x（修复
 * GHSA-5pwf-qwq7-cwxj 等高危漏洞）。domutils 4 去掉了 isTag，所以 css-select 5
 * 的「默认适配器」不再可用；但 react-native-svg（css-select 唯一使用方）每次调用
 * 都传入自带的 adapter，不会走默认路径。这里用与 react-native-svg css.tsx
 * 相同形态的自定义 adapter 锁住这一前提，防止升级依赖后静默坏掉 SvgCss。
 */
interface Node {
  tag: string;
  props: Record<string, string>;
  children: Node[];
  parent: Node | null;
}

function el(tag: string, props: Record<string, string> = {}, children: Node[] = []): Node {
  const node: Node = { tag, props, children, parent: null };
  for (const child of children) child.parent = node;
  return node;
}

const adapter = {
  isTag: (n: Node | string) => typeof n !== 'string',
  existsOne: (test: (n: Node) => boolean, elems: Node[]): boolean =>
    elems.some((e) => test(e) || adapter.existsOne(test, e.children)),
  getAttributeValue: (n: Node, name: string) => n.props[name],
  getChildren: (n: Node) => n.children,
  getName: (n: Node) => n.tag,
  getParent: (n: Node) => n.parent,
  getSiblings: (n: Node) => (n.parent ? n.parent.children : [n]),
  getText: () => '',
  hasAttrib: (n: Node, name: string) => Object.prototype.hasOwnProperty.call(n.props, name),
  removeSubsets: (nodes: Node[]) => nodes,
  findAll: (test: (n: Node) => boolean, elems: Node[]): Node[] => {
    const out: Node[] = [];
    const walk = (list: Node[]) => {
      for (const e of list) {
        if (test(e)) out.push(e);
        walk(e.children);
      }
    };
    walk(elems);
    return out;
  },
  findOne: (test: (n: Node) => boolean, elems: Node[]): Node | null => {
    for (const e of elems) {
      if (test(e)) return e;
      const hit = adapter.findOne(test, e.children);
      if (hit) return hit;
    }
    return null;
  },
};

describe('dependency overrides', () => {
  it('css-select 在 domutils 4 覆盖下仍可用 react-native-svg 式自定义 adapter 选择节点', () => {
    const require = createRequire(import.meta.url);
    const cssSelectModule = require('css-select') as {
      default: (query: string, root: Node, opts: unknown) => Node[];
    };
    const cssSelect = cssSelectModule.default;

    const rect = el('rect', { fill: 'red' });
    const style = el('style');
    const root = el('svg', {}, [style, el('g', {}, [rect, el('circle')])]);

    const opts = { xmlMode: true, adapter };
    expect(cssSelect('style', root, opts)).toEqual([style]);
    expect(cssSelect('*[fill]', root, opts)).toEqual([rect]);
    expect(cssSelect('g > rect', root, opts)).toEqual([rect]);
  });
});
