import { describe, it, expect } from 'vitest';
import { insertionChain, insertionOptions } from '../src/domain/insert';

describe('insertionChain', () => {
  it('spine pairs insert transition+step in correct order', () => {
    expect(insertionChain('step', 'transition')).toEqual(['transition', 'step']);
    expect(insertionChain('transition', 'step')).toEqual(['step', 'transition']);
    expect(insertionChain('initialStep', 'startTransition')).toEqual(['transition', 'step']);
  });
  it('same-kind spine neighbours insert the single bridging element', () => {
    expect(insertionChain('step', 'step')).toEqual(['transition']);
    expect(insertionChain('transition', 'transition')).toEqual(['step']);
  });
  it('action edges insert actions', () => {
    expect(insertionChain('step', 'action')).toEqual(['action']);
    expect(insertionChain('action', 'action')).toEqual(['action']);
    expect(insertionChain('action', 'step')).toEqual(['transition', 'step']);
    expect(insertionChain('action', 'transition')).toEqual(['step']);
    expect(insertionChain('transition', 'action')).toEqual(['step', 'action']);
  });
  it('divergence edges bridge with a single element', () => {
    expect(insertionChain('andSplit', 'step')).toEqual(['transition']);
    expect(insertionChain('step', 'andSplit')).toEqual(['transition']);
    expect(insertionChain('transition', 'orSplit')).toEqual(['step']);
    expect(insertionChain('orJoin', 'transition')).toEqual(['step']);
    expect(insertionChain('step', 'orJoin')).toEqual(['transition']);
  });
  it('falls back by source category for loop/jump/forced edges', () => {
    expect(insertionChain('loopNode', 'step')).toEqual(['transition']);
    // forcedCommand is in the action category (isActionType): pair insertion
    expect(insertionChain('forcedCommand', 'step')).toEqual(['transition', 'step']);
  });
});

describe('insertionOptions (user chooser, no guessing)', () => {
  it('step→transition offers pair first, then singles', () => {
    expect(insertionOptions('step', 'transition')).toEqual([
      ['transition', 'step'],
      ['transition'],
      ['step'],
    ]);
  });
  it('transition→step offers pair first, then singles', () => {
    expect(insertionOptions('transition', 'step')).toEqual([
      ['step', 'transition'],
      ['step'],
      ['transition'],
    ]);
  });
  it('action edges offer only the action', () => {
    expect(insertionOptions('step', 'action')).toEqual([['action']]);
    expect(insertionOptions('action', 'action')).toEqual([['action']]);
  });
  it('divergence edges offer the bridge plus pair/single alternatives', () => {
    expect(insertionOptions('andSplit', 'step')).toEqual([['transition'], ['step']]);
    expect(insertionOptions('transition', 'orSplit')).toEqual([['step'], ['transition']]);
  });
});
