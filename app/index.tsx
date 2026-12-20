import React from 'react';
import { Redirect, type Href } from 'expo-router';

export default function IndexRedirect(): React.JSX.Element {
  return <Redirect href={'/(tabs)' as Href} />;
}
