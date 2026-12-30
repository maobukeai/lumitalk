import { describe, expect, it } from 'vitest';
import type { PreviewDocumentCard } from '../../src/application/knowledgeUseCases';
import { chapterDisposition, importChapters, searchImportChapters } from '../../src/application/importDirectory';
import { selectImportSections } from '../../src/application/importSelection';

function section(index: number, hash: string, num?: number, name?: string, prior?: string): PreviewDocumentCard {
  return {
    title: '来信', sectionIndex: index, sectionTitle: '信件 ' + index, chapterIndex: num,
    chapterTitle: name, chapterId: num ? 'c' + num : undefined,
    isDuplicate: !!prior, duplicateOfIds: prior ? [prior] : [], contentHash: hash, rawSourceText: hash,
    dimension: 'empathy', summary: '', sourceLabel: '', coreMechanism: '', commonPitfall: '',
    mantra: '', exampleDialogue: '', userNote: '',
  };
}

describe('核对导入目录', () => {
  const cards = [
    section(1,'a',1,'来信 A'), section(2,'b',1,'来信 A','existing'), section(3,'a',2,'来信 A'),
    section(4,'d',7,'海岸 Ｂ'), section(5,'e'), section(6,'f',71,'海岸 C'),
  ];
  const kept = new Set(selectImportSections(cards,true));
  const chapters = importChapters(cards,kept);

  it('同名分章按原始身份归组，跳过既有节和文件内重复节时解释每一章的保留范围', () => {
    expect(chapters.map(c => c.chapterIndex)).toEqual([1,2,7,5,71]);
    expect(chapters.map(c => c.chapterTitle)).toEqual(['来信 A','来信 A','海岸 Ｂ','信件 5','海岸 C']);
    expect(chapters.map(c => chapterDisposition(c,true))).toEqual(['保留 1 / 2 节','将跳过','1 节','1 节','1 节']);
    expect(chapterDisposition(chapters[0]!,false)).toBe('2 节 · 重复 1');
    expect(chapters[0]!.cards).toEqual(cards.slice(0,2));
  });

  it('全宽数字按章号精确定位，章名支持多词组合与仅含重复节过滤，不检索正文', () => {
    expect(searchImportChapters(chapters,'００７',false)).toEqual([chapters[2]]);
    expect(searchImportChapters(chapters,'b   海',false)).toEqual([chapters[2]]);
    expect(searchImportChapters(chapters,'来信',true)).toEqual(chapters.slice(0,2));
    expect(searchImportChapters(chapters,'海岸',true)).toEqual([]);
    expect(searchImportChapters(chapters,'d',false)).toHaveLength(0);
    expect(searchImportChapters(chapters,'',false)).toBe(chapters);
    expect(searchImportChapters(chapters,'[.*',false)).toHaveLength(0);
  });
});
