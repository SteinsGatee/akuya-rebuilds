import React from 'react'
import { cn } from '@/lib/utils'
export function Input({className,...props}){
  return <input className={cn('w-full rounded-md border border-border bg-background px-3 py-2 text-base placeholder:text-muted-foreground',className)} {...props}/>
}
