import React from 'react'
import { Composition } from 'remotion'
import { TwoPhones } from './TwoPhones'

export const Root: React.FC = () => (
  <Composition id="TwoPhones" component={TwoPhones} durationInFrames={25 * 30} fps={30} width={1920} height={1080} />
)
