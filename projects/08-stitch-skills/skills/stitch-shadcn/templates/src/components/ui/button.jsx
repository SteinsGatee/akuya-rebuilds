import React from 'react'
import { Slot } from '@radix-ui/react-slot'
import { cva } from 'class-variance-authority'
import { cn } from '@/lib/utils'

const styles=cva('inline-flex items-center justify-center gap-2 rounded-md min-h-10 px-3 text-sm font-medium cursor-pointer disabled:pointer-events-none disabled:opacity-45 transition-colors',{
  variants:{variant:{
    default:'bg-primary text-primary-foreground hover:brightness-110',
    outline:'border border-border bg-background hover:bg-muted',
    ghost:'hover:bg-muted',
  }},defaultVariants:{variant:'default'}
})
export function Button({asChild=false,variant,className,...props}){
  const Component=asChild?Slot:'button'
  return <Component className={cn(styles({variant}),className)} {...props}/>
}
